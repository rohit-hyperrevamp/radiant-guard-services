import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, FileText, Loader2, Plus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { INVOICE_EXTRAS_QK } from "@/components/InvoiceExtraCharges";
import { arrearsForInvoice, type ArrearsRow } from "@/lib/rate-arrears";
import { logActivity } from "@/lib/activity-log";
import { ARREARS_INVOICES_QK, ArrearsInvoiceDialog, useSupplyFor } from "@/components/ArrearsInvoice";

export const ARREARS_QK = "contract-rate-arrears";
const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const month = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** Arrears of this site (from approved closed-month rate changes) relevant to the invoice period. */
export function usePendingArrears(unitId: string, start: string, end: string) {
  const q = useQuery({
    queryKey: [ARREARS_QK, unitId],
    enabled: Boolean(unitId),
    queryFn: async (): Promise<ArrearsRow[]> => {
      const { data, error } = await supabase.from("contract_rate_arrears" as never).select("*").eq("unit_id", unitId).order("period_start");
      if (error) throw error;
      return (data ?? []) as unknown as ArrearsRow[];
    },
  });
  const r = arrearsForInvoice(q.data ?? [], start, end);
  // Pending arrears nobody has decided on for this invoice (not skipped with a reason for it).
  const undecided = r.pending.filter((a) => !(a.deferrals ?? []).some((d) => d.invoice_period_end === end));
  return { ...r, undecided, isLoading: q.isLoading, isReady: q.isSuccess, error: q.error, refetch: q.refetch };
}

function useArrearsActions(start: string, end: string) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [ARREARS_QK] });
    void qc.invalidateQueries({ queryKey: [INVOICE_EXTRAS_QK] });
  };
  return {
    async add(rows: ArrearsRow[]) {
      for (const r of rows) {
        const { error } = await supabase.rpc("arrears_add_to_invoice" as never, { _id: r.id, _period_start: start, _period_end: end } as never);
        if (error) { refresh(); toast.error(error.message); return false; }
        void logActivity({ module: "Invoice", action: "update", entityType: "contract_rate_arrears", entityId: r.id, entityLabel: `Arrears ${month(r.period_start)} added to invoice`, details: { amount: r.amount, invoice: `${start}..${end}` } });
      }
      refresh();
      toast.success(rows.length === 1 ? "Arrears added to this invoice" : `${rows.length} arrears added to this invoice`);
      return true;
    },
    async remove(r: ArrearsRow) {
      const { error } = await supabase.rpc("arrears_remove_from_invoice" as never, { _id: r.id } as never);
      refresh();
      if (error) return toast.error(error.message);
      toast.success("Arrears taken off this invoice — pending again");
    },
    /** A separate arrears invoice with its own number (ARR/<FY>/0001); returns its id. */
    async separate(rows: ArrearsRow[], intraState: boolean): Promise<string | null> {
      const { data, error } = await supabase.rpc("arrears_make_invoice" as never, { _ids: rows.map((r) => r.id), _intra_state: intraState } as never);
      refresh();
      void qc.invalidateQueries({ queryKey: [ARREARS_INVOICES_QK] });
      void qc.invalidateQueries({ queryKey: ["rate-revision-board"] });
      if (error) { toast.error(error.message); return null; }
      void logActivity({ module: "Invoice", action: "create", entityType: "arrears_invoices", entityId: String(data ?? ""), entityLabel: `Arrears invoice for ${rows.length} period(s)`, details: { total: rows.reduce((s, r) => s + Number(r.amount), 0) } });
      toast.success("Arrears invoice made — print it and send it to the client");
      return String(data ?? "") || null;
    },
    async defer(rows: ArrearsRow[], reason: string) {
      const { error } = await supabase.rpc("arrears_defer" as never, { _ids: rows.map((r) => r.id), _period_end: end, _reason: reason } as never);
      refresh();
      if (error) { toast.error(error.message); return false; }
      return true;
    },
  };
}

/** Highlighted box on the invoice page: pending arrears of earlier months, with + Add to this invoice. */
export function PendingArrearsPanel({ unitId, start, end, canEdit, finalised }: { unitId: string; start: string; end: string; canEdit: boolean; finalised: boolean }) {
  const { pending, added, pendingTotal } = usePendingArrears(unitId, start, end);
  const act = useArrearsActions(start, end);
  const sup = useSupplyFor(unitId);
  const [busy, setBusy] = useState<string | null>(null);
  const [separateFor, setSeparateFor] = useState<ArrearsRow | null>(null);
  const [openInvoice, setOpenInvoice] = useState<string | null>(null);
  if (!pending.length && !added.length) return null;
  const run = async (key: string, fn: () => Promise<unknown>) => { setBusy(key); try { await fn(); } finally { setBusy(null); } };
  const canAct = canEdit && !finalised;

  return (
    <div data-testid="pending-arrears" className="space-y-2">
      {pending.length > 0 && (
        <div className="rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-amber-950 shadow-sm dark:bg-amber-500/15 dark:text-amber-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" /><span className="relative inline-flex h-3 w-3 rounded-full bg-amber-600" /></span>
              <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300" />
              <span className="font-semibold">Pending arrears from earlier months — {money(pendingTotal)}</span>
            </div>
            {canAct && pending.length > 1 && (
              <Button size="sm" disabled={!!busy} onClick={() => void run("all", () => act.add(pending))} className="bg-amber-600 text-white hover:bg-amber-700">
                {busy === "all" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />} Add all to this invoice
              </Button>
            )}
          </div>
          <p className="mt-1 text-xs opacity-80">A rate change or an attendance correction for these months was approved after they were closed. The closed invoices keep their amounts; add the difference here, or bill it on a separate arrears invoice.</p>
          <div className="mt-2 divide-y divide-amber-500/30 rounded-lg border border-amber-500/40 bg-white/70 dark:bg-black/20">
            {pending.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Arrears for {day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""}</div>
                  <div className="truncate text-xs opacity-75" title={r.reason}>Reason: {r.reason || "—"}</div>
                  {r.deferrals?.length ? <div className="text-xs opacity-75">Skipped on {r.deferrals.length} earlier invoice(s): “{r.deferrals[r.deferrals.length - 1].reason}”</div> : null}
                </div>
                <div className="font-semibold tabular-nums">{money(r.amount)}</div>
                {canAct && (
                  <>
                    <Button size="sm" disabled={!!busy} onClick={() => void run(r.id, () => act.add([r]))} className="bg-amber-600 text-white hover:bg-amber-700">
                      {busy === r.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />} Add to this invoice
                    </Button>
                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setSeparateFor(r)}>
                      <FileText className="mr-1 h-4 w-4" /> Arrears invoice
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
          {finalised && <p className="mt-1 text-xs font-medium">This invoice is final — add them to the next invoice.</p>}
        </div>
      )}

      {added.length > 0 && (
        <div className="rounded-xl border border-emerald-500/50 bg-emerald-50 p-3 text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-100">
          <div className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" /> Arrears added to this invoice</div>
          {added.map((r) => (
            <div key={r.id} className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="flex-1">{day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""} — shown as an extra charge line</span>
              <span className="font-semibold tabular-nums">{money(r.amount)}</span>
              {canAct && (
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void run(r.id, () => act.remove(r))}>
                  <X className="mr-1 h-4 w-4" /> Remove
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!separateFor} onOpenChange={(o) => { if (!o) setSeparateFor(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Make a separate arrears invoice?</DialogTitle>
            <DialogDescription>
              {separateFor ? `${day(separateFor.period_start)} – ${day(separateFor.period_end)} · ${money(separateFor.amount)} + GST. ` : ""}
              It gets its own number (ARR/…), prints with an “Arrears” banner, and these arrears stop showing as pending.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSeparateFor(null)}>Cancel</Button>
            <Button type="button" data-no-confirm="true" disabled={!!busy || !sup.ready} onClick={() => separateFor && void run("sep", async () => { const id = await act.separate([separateFor], sup.intraState); if (id) { setSeparateFor(null); setOpenInvoice(id); } })}>
              <FileText className="mr-1.5 h-4 w-4" /> Make arrears invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {openInvoice ? <ArrearsInvoiceDialog invoiceId={openInvoice} onClose={() => setOpenInvoice(null)} /> : null}
    </div>
  );
}

/** Before "Generate final invoice": pending arrears must be added, or skipped with a reason. */
export function ArrearsBeforeFinalDialog({ open, onOpenChange, unitId, start, end, onContinue }: {
  open: boolean; onOpenChange: (o: boolean) => void; unitId: string; start: string; end: string; onContinue: () => void;
}) {
  const { pending, pendingTotal } = usePendingArrears(unitId, start, end);
  const act = useArrearsActions(start, end);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pending arrears for this site</DialogTitle>
          <DialogDescription>
            {pending.length} arrears ({money(pendingTotal)}) from earlier months are not on this invoice yet.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-1 rounded-lg border-2 border-amber-500 bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-500/15 dark:text-amber-100">
          {pending.map((r) => (
            <li key={r.id} className="flex justify-between gap-2"><span>{day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""}</span><b className="tabular-nums">{money(r.amount)}</b></li>
          ))}
        </ul>
        <div className="space-y-1.5">
          <Label htmlFor="arrears-defer-reason" className="text-xs font-semibold text-muted-foreground">Not adding them now? Write why (they stay pending for the next invoice)</Label>
          <Textarea id="arrears-defer-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client asked for a separate arrears invoice next month" />
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={busy || !reason.trim()} data-no-confirm="true"
            onClick={async () => { setBusy(true); const ok = await act.defer(pending, reason.trim()); setBusy(false); if (ok) { onOpenChange(false); onContinue(); } }}>
            Skip with reason and continue
          </Button>
          <Button type="button" disabled={busy} data-no-confirm="true" className="bg-amber-600 text-white hover:bg-amber-700"
            onClick={async () => { setBusy(true); const ok = await act.add(pending); setBusy(false); if (ok) onOpenChange(false); }}>
            <Plus className="mr-1.5 h-4 w-4" /> Add all to this invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
