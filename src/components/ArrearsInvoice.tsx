// Arrears invoice (rate revision for months already invoiced): its own number series ARR/<FY>/0001,
// printed on the normal tax-invoice layout with a highlighted "Arrears — rate revision" banner and one
// line per closed period, plus the client's payment proof (owner 22-Dec).
import { unitPartyName } from "@/lib/unit-alias";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TaxInvoiceSheet, type TaxInvoiceData } from "@/components/TaxInvoiceSheet";
import { InvoicePaymentsCard } from "@/components/InvoicePayments";
import { useOrgSettings } from "@/lib/org-settings";
import { resolveGstBillingBranch, useGstBillingBranches } from "@/lib/gst-billing";
import { useCurrentGstOption } from "@/lib/contract-gst";
import { invoiceDateLabel, isIntraStateSupply } from "@/lib/gst-tax";
import { gstinStateCode } from "@/lib/gstin";
import { useCurrentPermissions } from "@/lib/rbac";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };
const dmy = (d: string) => d.split("-").reverse().join("-");
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

export type ArrearsInvoice = {
  id: string; invoice_no: string; unit_id: string; contract_id: string | null; invoice_date: string;
  taxable: number; cgst: number; sgst: number; igst: number; tax_total: number; rounding: number; total: number;
  intra_state: boolean; gst_enabled: boolean; status: "issued" | "cancelled"; cancel_reason: string;
  lines: { id: string; period_start: string; period_end: string; role: string; old_amount: number; new_amount: number; amount: number }[];
};
export const ARREARS_INVOICES_QK = "arrears-invoices";

type Party = {
  id: string; code: string | null; name: string | null; real_name_source?: string | null; customer_name: string; billing_state: string | null; gstin: string;
  address: string[];
};

/** The client's billing details exactly as the invoice page reads them. */
export function useInvoiceParty(unitId: string | null | undefined) {
  return useQuery({
    queryKey: ["invoice-party", unitId],
    enabled: !!unitId,
    queryFn: async (): Promise<Party | null> => {
      const { data } = await db.from("units")
        .select("id, code, name, real_name_source, customer_id, gst_number, billing_address1, billing_address2, billing_city, billing_district, billing_state, billing_pincode")
        .eq("id", unitId).maybeSingle();
      if (!data) return null;
      const [{ data: cust }, { data: gsts }] = await Promise.all([
        db.from("customers").select("name, billing_address1, billing_address2, billing_city, billing_district, billing_state, billing_pincode").eq("id", data.customer_id ?? "").maybeSingle(),
        db.from("customer_gst_numbers").select("gstin, state_name").eq("customer_id", data.customer_id ?? ""),
      ]);
      const list = (gsts ?? []) as { gstin: string; state_name: string | null }[];
      const gstin = list.find((g) => (g.state_name ?? "").toLowerCase() === (data.billing_state ?? "").toLowerCase())?.gstin ?? list[0]?.gstin ?? data.gst_number ?? "";
      const c = (cust ?? {}) as Record<string, string | null>;
      return {
        id: data.id, code: data.code, name: data.name, real_name_source: data.real_name_source ?? null, customer_name: c.name ?? "", billing_state: data.billing_state ?? c.billing_state ?? null, gstin,
        address: [
          data.billing_address1 ?? c.billing_address1 ?? "",
          data.billing_address2 ?? c.billing_address2 ?? "",
          [data.billing_city ?? c.billing_city, data.billing_district ?? c.billing_district, data.billing_pincode ?? c.billing_pincode].filter(Boolean).join(", "),
        ],
      };
    },
  });
}

/** Supplier branch and CGST+SGST vs IGST for this client, the invoice page's rule. */
export function useSupplyFor(unitId: string | null | undefined) {
  const party = useInvoiceParty(unitId);
  const { data: org } = useOrgSettings();
  const { data: branches = [] } = useGstBillingBranches();
  const gst = useCurrentGstOption(unitId);
  const branch = resolveGstBillingBranch(branches, party.data?.billing_state, org, gst.data);
  const companyState = (branch?.stateName ?? org?.company_state ?? "Maharashtra").trim();
  const intraState = isIntraStateSupply(party.data?.billing_state, companyState, gst.data);
  return { party: party.data ?? null, org: org ?? null, branch, companyState, intraState, ready: !!party.data && !!org && gst.isSuccess };
}

export function ArrearsInvoiceDialog({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useCurrentPermissions();
  const canEdit = can("invoice", "edit");
  const q = useQuery({
    queryKey: [ARREARS_INVOICES_QK, "one", invoiceId],
    queryFn: async (): Promise<ArrearsInvoice | null> => {
      const { data, error } = await db.from("arrears_invoices").select("*").eq("id", invoiceId).maybeSingle();
      if (error) throw new Error(error.message);
      return data as ArrearsInvoice | null;
    },
  });
  const inv = q.data;
  // The difference of a corrected attendance is not a rate revision: say so on the paper.
  const fixQ = useQuery({
    queryKey: [ARREARS_INVOICES_QK, "corrections", invoiceId],
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await db.from("contract_rate_arrears").select("*").eq("arrears_invoice_id", invoiceId);
      if (error) throw new Error(error.message);
      return ((data ?? []) as { id: string; correction_id?: string | null }[]).filter((r) => r.correction_id).map((r) => r.id);
    },
  });
  const fixes = fixQ.data ?? [];
  const sup = useSupplyFor(inv?.unit_id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const sheet: TaxInvoiceData | null = inv && sup.ready && fixQ.isFetched ? {
    invoiceNumber: inv.invoice_no,
    invoiceDate: invoiceDateLabel(inv.invoice_date),
    periodLabel: inv.lines.length ? `${dmy(inv.lines[0].period_start)} To ${dmy(inv.lines[inv.lines.length - 1].period_end)}` : "",
    banner: inv.lines.length > 0 && inv.lines.every((l) => fixes.includes(l.id)) ? "Attendance correction" : "Arrears — rate revision",
    company: {
      name: sup.org?.company_name ?? "", registeredAddress: sup.branch?.registeredAddress ?? sup.org?.registered_address ?? "",
      corporateAddress: sup.branch?.corporateAddress ?? sup.org?.corporate_address ?? "", gstin: sup.branch?.gstin ?? sup.org?.company_gstin ?? "",
      stateName: sup.companyState, stateCode: sup.branch?.stateCode ?? sup.org?.company_state_code ?? "", cin: sup.org?.cin ?? "", pan: sup.org?.pan ?? "",
      email: sup.org?.email ?? "", phone: sup.org?.phone ?? "", bankName: sup.org?.bank_name ?? "", bankAccountNo: sup.org?.bank_account_no ?? "",
      bankBranch: sup.org?.bank_branch ?? "", bankIfsc: sup.org?.bank_ifsc ?? "", supplierType: sup.org?.supplier_type ?? "",
      msmeUdyamNo: sup.org?.msme_udyam_no ?? "", pfNumber: sup.org?.pf_number ?? "", esicNumber: sup.org?.esic_number ?? "",
      declaration: sup.org?.invoice_declaration ?? "", note: sup.org?.invoice_note ?? "",
    },
    party: {
      name: unitPartyName(sup.party), addressLines: sup.party?.address ?? [],
      gstin: sup.party?.gstin ?? "", stateName: sup.party?.billing_state ?? "", stateCode: gstinStateCode(sup.party?.gstin ?? "") || "",
    },
    lines: inv.lines.map((l) => ({
      id: l.id,
      description: `Arrears for ${day(l.period_start)} to ${day(l.period_end)}${l.role ? ` (${l.role})` : ""} — ${fixes.includes(l.id) ? "attendance correction" : "rate revision"}`,
      hsnSac: "998525", quantityLabel: "1", rate: Number(l.amount), per: "Lump sum", amount: Number(l.amount),
    })),
    totalQuantityLabel: "",
    taxableValue: Number(inv.taxable), gstEnabled: inv.gst_enabled,
    cgstRate: 9, sgstRate: 9, cgst: Number(inv.cgst), sgst: Number(inv.sgst), igstRate: inv.intra_state ? 0 : 18, igst: Number(inv.igst),
    roundingOff: Number(inv.rounding), grandTotal: Number(inv.total),
  } : null;

  async function cancel() {
    setBusy(true);
    const { error } = await db.rpc("arrears_invoice_cancel", { _id: invoiceId, _reason: reason });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Arrears invoice cancelled — the arrears are pending again");
    void qc.invalidateQueries({ queryKey: [ARREARS_INVOICES_QK] });
    void qc.invalidateQueries({ queryKey: ["contract-rate-arrears"] });
    void qc.invalidateQueries({ queryKey: ["rate-revision-board"] });
    onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Arrears invoice {inv?.invoice_no ?? ""}</DialogTitle>
          <DialogDescription>
            {inv?.status === "cancelled" ? `Cancelled: ${inv.cancel_reason}` : "Separate invoice for the rate-revision difference of months already invoiced. Press PDF to print or save it, then send it to the client."}
          </DialogDescription>
        </DialogHeader>
        {!inv || !sheet ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : (
          <div className="space-y-4">
            {inv.status === "issued" ? (
              <InvoicePaymentsCard arrearsInvoiceId={inv.id} invoiceNo={inv.invoice_no} total={Number(inv.total)} canEdit={canEdit} />
            ) : null}
            <TaxInvoiceSheet data={sheet} />
            {canEdit && inv.status === "issued" ? (
              cancelling ? (
                <div className="space-y-2 rounded-xl border border-destructive/40 p-3">
                  <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this arrears invoice cancelled? (the number stays used)" />
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setCancelling(false)}>Keep it</Button>
                    <Button variant="destructive" size="sm" disabled={busy || !reason.trim()} onClick={() => void cancel()}>Cancel this invoice</Button>
                  </div>
                </div>
              ) : (
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setCancelling(true)}><Ban className="mr-1.5 h-4 w-4" /> Cancel this arrears invoice</Button>
              )
            ) : null}
          </div>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
