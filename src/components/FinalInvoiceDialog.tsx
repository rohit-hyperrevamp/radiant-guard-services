import { dateRangeLabel } from "@/lib/date-range-label";
import { FittedDocument } from "@/components/FittedDocument";
import { TaxInvoiceSheet, type TaxInvoiceData } from "@/components/TaxInvoiceSheet";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { FileCheck2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  buildInvoiceNumber,
  fiscalYearLabel,
  monthCode,
  useInvoiceNumberSeries,
  useInvoiceNumberTokens,
} from "@/lib/invoice-numbering";
import { FINAL_INVOICE_QK, generateFinalInvoice } from "@/lib/final-invoice";
import { fmtMoney } from "@/lib/contract-finance";
import { logActivity } from "@/lib/activity-log";
import { loadPeriodGstOptions } from "@/lib/contract-gst";
import {
  finalInvoiceGrandTotal,
  finalInvoiceTax,
  invoiceCompanyState,
  istDateISO,
  isIntraStateSupply,
  sharedGstOption,
  ALWAYS_IGST,
} from "@/lib/gst-tax";
import {
  loadGstBillingBranches,
  resolveGstBillingBranch,
  useGstBillingBranches,
} from "@/lib/gst-billing";
import { useOrgSettings } from "@/lib/org-settings";
import { errorText } from "@/lib/form-copy";

// ---------------------------------------------------------------------------
// Generate final invoice — the only place an invoice number is consumed.
// Selected sites are grouped per client + billing state (the number series is
// state-driven); each group takes exactly one number on the chosen date.
// ---------------------------------------------------------------------------

export type FinalInvoiceTarget = {
  unitId: string;
  unitLabel: string;
  customerId: string | null;
  customerName: string;
  billingState: string | null;
  periodStart: string;
  periodEnd: string;
  taxableValue: number;
  /** Invoice part from the contract's split rules (default main). */
  partKey?: string | null;
  partLabel?: string | null;
};

type Group = {
  key: string;
  customerId: string | null;
  customerName: string;
  billingState: string | null;
  periodStart: string;
  periodEnd: string;
  partKey: string | null;
  partLabel: string | null;
  targets: FinalInvoiceTarget[];
  taxableValue: number;
};

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function FinalInvoiceDialog({
  open,
  onOpenChange,
  targets,
  onDone,
  preview,
  check,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  targets: FinalInvoiceTarget[];
  onDone?: () => void;
  /** The document as it will print (owner 23-Dec: Generate shows the preview first, then issues it). */
  preview?: TaxInvoiceData | null;
  /** "Check before you generate": warnings only, never blocks Generate. */
  check?: ReactNode;
}) {
  const qc = useQueryClient();
  // Default to today's date in India: the UTC date is yesterday before 05:30 IST.
  const [invoiceDate, setInvoiceDate] = useState(() => istDateISO());
  const orgQ = useOrgSettings();
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setInvoiceDate(istDateISO());
      setTokens({});
    }
  }, [open]);

  const dateObj = useMemo(() => {
    const d = new Date(`${invoiceDate}T00:00:00`);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }, [invoiceDate]);
  const fy = fiscalYearLabel(dateObj);
  const mc = monthCode(dateObj);

  const seriesQ = useInvoiceNumberSeries(fy);
  const tokensQ = useInvoiceNumberTokens();

  const gstBranchesQ = useGstBillingBranches();
  const resolveSeries = (state: string | null) => {
    const list = (seriesQ.data ?? []).filter((s) => s.enabled);
    // Only a site with no billing state at all uses the head-office (MH) series.
    if (!String(state ?? "").trim()) return list.find((s) => s.state_code === "MH") ?? null;
    const own = list.find((s) => norm(s.state_name) === norm(state));
    if (own) return own;
    // No series of the client's own state: the number follows the Radiant GST
    // registration that issues the invoice (same supplier rule as the tax split),
    // e.g. a Rajasthan client is invoiced under the Maharashtra GSTIN, so it takes
    // the Maharashtra series. A state where Radiant itself is registered but has
    // no series still stops here, so one state's numbering never sits beside
    // another state's GSTIN.
    const supplier = resolveGstBillingBranch(gstBranchesQ.data ?? [], state, orgQ.data ?? null);
    if (!supplier || norm(supplier.stateName) === norm(state)) return null;
    return list.find((s) => norm(s.state_name) === norm(supplier.stateName)) ?? null;
  };

  // A Super-Admin-reopened invoice for exactly the same sites / period / part is re-issued
  // by generate_final_invoice under its ORIGINAL number — show that number, not the next one.
  const periodsKey = Array.from(new Set(targets.map((t) => `${t.periodStart}|${t.periodEnd}`))).sort().join(",");
  const reservedQ = useQuery({
    queryKey: ["final-invoice-reserved", periodsKey],
    enabled: open && targets.length > 0,
    queryFn: async () => {
      const starts = Array.from(new Set(targets.map((t) => t.periodStart)));
      const { data, error } = await supabase
        .from("final_invoices" as never)
        .select("id, invoice_no, invoice_date, period_start, period_end, part_key, final_invoice_reopens(unit_ids, reopened_at), final_invoice_units(id)")
        .not("reopened_at", "is", null)
        .in("period_start", starts);
      if (error) return [];
      return ((data ?? []) as unknown as Array<{
        invoice_no: string; invoice_date: string | null; period_start: string; period_end: string; part_key: string | null;
        final_invoice_reopens: { unit_ids: string[]; reopened_at: string }[] | null;
        final_invoice_units: { id: string }[] | null;
      }>)
        .filter((f) => !(f.final_invoice_units ?? []).length)
        .map((f) => {
          const last = [...(f.final_invoice_reopens ?? [])].sort((a, b) => b.reopened_at.localeCompare(a.reopened_at))[0];
          return {
            invoiceNo: f.invoice_no,
            invoiceDate: f.invoice_date,
            key: `${f.period_start}|${f.period_end}|${f.part_key ?? "main"}|${[...(last?.unit_ids ?? [])].sort().join(",")}`,
          };
        });
    },
  });
  const reservedNo = (g: { periodStart: string; periodEnd: string; partKey: string | null; targets: { unitId: string }[] }) => {
    const key = `${g.periodStart}|${g.periodEnd}|${g.partKey ?? "main"}|${Array.from(new Set(g.targets.map((t) => t.unitId))).sort().join(",")}`;
    return (reservedQ.data ?? []).find((r) => r.key === key)?.invoiceNo ?? null;
  };

  // Hard stop: a selection spanning states can never become one invoice.
  const mixedStates = useMemo(() => {
    const set = new Set(targets.map((t) => norm(t.billingState)));
    return set.size > 1;
  }, [targets]);

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const t of targets) {
      const key = `${t.customerId ?? t.customerName}|${norm(t.billingState)}|${t.periodStart}|${t.periodEnd}|${t.partKey ?? "main"}`;
      const g = map.get(key) ?? {
        key,
        customerId: t.customerId,
        customerName: t.customerName,
        billingState: t.billingState,
        periodStart: t.periodStart,
        periodEnd: t.periodEnd,
        partKey: t.partKey ?? null,
        partLabel: t.partLabel ?? null,
        targets: [],
        taxableValue: 0,
      };
      g.targets.push(t);
      g.taxableValue += t.taxableValue;
      map.set(key, g);
    }
    return Array.from(map.values());
  }, [targets]);

  // A re-issued invoice starts with its own date, not today's: same number, same financial year.
  const reservedDate = groups.length === 1
    ? (reservedQ.data ?? []).find((r) => r.invoiceNo === reservedNo(groups[0]))?.invoiceDate ?? null
    : null;
  useEffect(() => {
    if (open && reservedDate) setInvoiceDate(reservedDate.slice(0, 10));
  }, [open, reservedDate]);

  const madeRef = useRef(new Set<string>());
  useEffect(() => {
    if (open) madeRef.current = new Set();
  }, [open]);
  const submit = async () => {
    setBusy(true);
    const issued: string[] = [];
    // Already made before an earlier break in this window: a retry goes on with the rest.
    const todo = groups.filter((g) => !madeRef.current.has(g.key));
    try {
      if (mixedStates)
        throw new Error("Invoices cannot span multiple states. Select sites from one state only.");
      const [gstOptions, gstBranches] = await Promise.all([
        loadPeriodGstOptions(targets),
        loadGstBillingBranches(),
      ]);
      for (const g of todo) {
        const series = resolveSeries(g.billingState);
        if (!series)
          throw new Error(`No invoice number series set up for ${g.billingState ?? "this state"}`);
        const taxable = Math.round(g.taxableValue * 100) / 100;
        // Same supplier-state rule as the invoice detail page (branch, else org_settings.company_state).
        const choices = g.targets.map((t) => gstOptions.get(t.unitId));
        const gstChoice = sharedGstOption(choices);
        if (!gstChoice && choices.includes(ALWAYS_IGST))
          throw new Error("Some of these sites are set to Always IGST and some are not. Make the GST choice the same on their contracts, or invoice them separately.");
        const supplier = resolveGstBillingBranch(gstBranches, g.billingState, orgQ.data ?? null, gstChoice);
        const intraState = isIntraStateSupply(
          g.billingState,
          invoiceCompanyState(supplier?.stateName, orgQ.data?.company_state),
          gstChoice,
        );
        const tax = finalInvoiceTax(
          g.targets.map((t) => ({
            taxableValue: t.taxableValue,
            gstOption: gstOptions.get(t.unitId),
          })),
          intraState,
        );
        const result = await generateFinalInvoice({
          unitIds: g.targets.map((t) => t.unitId),
          periodStart: g.periodStart,
          periodEnd: g.periodEnd,
          invoiceDate,
          billingState: g.billingState,
          clientToken: tokens[g.key] || null,
          customerId: g.customerId,
          partyName: g.customerName,
          taxableValue: taxable,
          taxTotal: tax,
          // Exactly the printed grand total.
          totalValue: finalInvoiceGrandTotal(taxable, tax),
          partKey: g.partKey,
          partLabel: g.partLabel,
        });
        issued.push(result.invoice_no);
        madeRef.current.add(g.key);
        void logActivity({
          module: "Invoicing",
          action: "create",
          entityType: "final_invoice",
          entityId: result.final_invoice_id,
          entityLabel: result.invoice_no,
          details: {
            party: g.customerName,
            state: g.billingState,
            units: g.targets.map((t) => t.unitLabel),
            period: `${g.periodStart} to ${g.periodEnd}`,
            invoice_date: invoiceDate,
          },
        });
      }
      toast.success(
        issued.length === 1
          ? `Final invoice ${issued[0]} generated`
          : `${issued.length} final invoices generated`,
      );
      onOpenChange(false);
      onDone?.();
    } catch (e) {
      const why = errorText(e, "Could not generate the final invoice");
      toast.error(issued.length ? `${issued.join(", ")} generated. The next one was not made: ${why}. Press Generate again for the rest.` : why, issued.length ? { duration: 15_000 } : undefined);
    } finally {
      for (const key of [FINAL_INVOICE_QK, "invoice-number-series", "invoice-number-registry", "period-status-v1"])
        void qc.invalidateQueries({ queryKey: [key] });
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-workspace={preview ? "" : undefined} className={preview ? "max-h-[94vh] overflow-y-auto" : "max-w-2xl sm:max-w-2xl"}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-primary" /> Generate final invoice
          </DialogTitle>
          <DialogDescription>
            An invoice number is taken from the billing state's series for the invoice date. Once
            issued it can never be released or reused.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          {check}
          {preview ? (
            <div className="min-w-0 overflow-x-auto rounded-xl border-2 border-dashed border-primary/40 p-2">
              <div className="px-1 pb-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">Preview — the document that will be issued (number given on Generate)</div>
              <FittedDocument><TaxInvoiceSheet data={{ ...preview, invoiceNumber: "DRAFT (number given on Generate)", banner: "DRAFT PREVIEW — not issued yet" }} /></FittedDocument>
            </div>
          ) : null}
          {mixedStates && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] font-medium text-destructive">
              The selected sites belong to more than one state. An invoice number is state-specific,
              so one invoice cannot cover multiple states — select sites from a single state.
            </div>
          )}
          <div className="grid gap-1.5 sm:max-w-[220px]">
            <Label htmlFor="final-invoice-date">Invoice date</Label>
            <Input
              id="final-invoice-date"
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              className="h-10 rounded-xl"
            />
            <span className="text-[11px] text-muted-foreground">
              Series month {mc}
              {fy}
            </span>
          </div>

          <div className="space-y-2">
            {groups.map((g) => {
              const series = resolveSeries(g.billingState);
              const stateTokens = (tokensQ.data ?? []).filter(
                (t) => t.enabled && t.state_code === series?.state_code,
              );
              const reserved = reservedNo(g);
              const preview = reserved
                ? `${reserved} (reserved — re-issued)`
                : series
                ? buildInvoiceNumber({
                    prefix: series.number_prefix,
                    monthCode: mc,
                    fiscalYear: fy,
                    token: tokens[g.key] || null,
                    sequence: series.last_sequence + 1,
                    padding: series.seq_padding,
                  })
                : "—";
              return (
                <div key={g.key} className="rounded-xl border border-border/70 bg-muted/20 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{g.customerName}</div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {g.billingState ?? "State not set"} · {g.targets.length} site
                        {g.targets.length > 1 ? "s" : ""} · {dateRangeLabel(g.periodStart, g.periodEnd)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        Taxable
                      </div>
                      <div className="text-sm font-semibold tabular-nums">
                        {fmtMoney(g.taxableValue)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)] sm:items-center">
                    <Select
                      value={tokens[g.key] || "none"}
                      onValueChange={(v) =>
                        setTokens((p) => ({ ...p, [g.key]: v === "none" ? "" : v }))
                      }
                    >
                      <SelectTrigger className="h-9 rounded-lg" aria-label="Client code">
                        <SelectValue placeholder="No client code" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No client code</SelectItem>
                        {stateTokens.map((t) => (
                          <SelectItem key={t.id} value={t.token}>
                            {t.token}
                            {t.sample_party_name ? ` · ${t.sample_party_name}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="truncate rounded-lg border border-dashed border-primary/40 bg-background px-3 py-1.5 text-sm font-semibold tabular-nums">
                      {preview}
                    </div>
                  </div>

                  <div className="mt-2 truncate text-[11px] text-muted-foreground">
                    {g.targets.map((t) => t.unitLabel).join(" · ")}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={
              busy ||
              mixedStates ||
              groups.length === 0 ||
              seriesQ.isLoading ||
              orgQ.isLoading ||
              gstBranchesQ.isLoading
            }
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileCheck2 className="h-4 w-4" />
            )}
            {busy
              ? "Generating…"
              : `Generate ${groups.length > 1 ? `${groups.length} invoices` : "invoice"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
