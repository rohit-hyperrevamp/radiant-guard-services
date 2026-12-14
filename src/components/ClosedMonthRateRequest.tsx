import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Paperclip, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { computePayArrears, computeRateArrears, type ArrearsLine, type ArrearsRate, type ClosedInfo, type PayArrearsLine } from "@/lib/rate-arrears";
import { logActivity } from "@/lib/activity-log";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const fmtDay = (d: string | null | undefined) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

/**
 * A rate change that starts in a closed month (invoiced or payroll processed) cannot be approved
 * directly. This sends it to the "Rate change in a closed month" workflow with a reason, a proof file
 * and the arrears worked out by the invoice engine — the approver sees the exact amounts.
 */
export function ClosedMonthRateRequest({
  open,
  onOpenChange,
  info,
  revisionId,
  resourceId,
  rate,
  label,
  from,
  to,
  onSent,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  info: ClosedInfo | null;
  revisionId: string;
  resourceId: string;
  rate: ArrearsRate;
  label: string;
  from: string;
  to: string;
  onSent: () => void;
}) {
  const [lines, setLines] = useState<ArrearsLine[] | null>(null);
  const [payLines, setPayLines] = useState<PayArrearsLine[] | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !info?.closed || !info.unit_id) return;
    let live = true;
    setLines(null);
    setPayLines(null);
    setCalcError(null);
    const args = { unitId: info.unit_id, resourceId, rate, from, to, periods: info.periods };
    // Client arrears (invoice engine) and staff arrears (payroll engine) — both frozen for the approver.
    Promise.all([computeRateArrears(args), computePayArrears(args)])
      .then(([l, p]) => { if (live) { setLines(l); setPayLines(p); } })
      .catch((e: unknown) => { if (live) setCalcError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
    // The draft's rate is fixed while the dialog is open; recalculating on every render would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, info, resourceId, revisionId, from, to]);

  useEffect(() => {
    if (!open) { setReason(""); setFile(null); }
  }, [open]);

  if (!info) return null;
  const total = (lines ?? []).reduce((s, l) => s + l.amount, 0);
  const payTotal = (payLines ?? []).reduce((s, l) => s + l.amount, 0);
  const payNet = (payLines ?? []).reduce((s, l) => s + l.net, 0);
  const forwardFrom = info.first_open <= to ? info.first_open : null;

  async function send() {
    if (!lines || !payLines) return;
    if (!reason.trim()) return toast.error("Write the reason for the change");
    if (!file) return toast.error("Attach the proof (client letter or wage notification)");
    setBusy(true);
    const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80);
    const path = `rate-change-proofs/${resourceId}/${Date.now()}-${safe}`;
    const up = await supabase.storage.from("contract-copies").upload(path, file, { upsert: false });
    if (up.error) { setBusy(false); return toast.error(up.error.message); }
    const { data, error } = await supabase.rpc("request_closed_month_rate_change" as never, {
      _revision_id: revisionId, _from: from, _to: to, _reason: reason.trim(), _proof_path: path, _arrears: lines, _label: label, _pay_arrears: payLines,
    } as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Contract Rate Card", action: "request", entityType: "approval_requests", entityId: String(data ?? ""), entityLabel: `${label} closed-month rate change`, details: { from, to, arrears: total, staff_arrears: payTotal } });
    toast.success("Sent for approval — Leadership will see the reason, the proof and the arrears.");
    onOpenChange(false);
    onSent();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>This month is already closed</DialogTitle>
          <DialogDescription>
            {label}: the change starts on {fmtDay(from)}, but {info.reason?.replace(/^Closed month: /, "") ?? "that month is closed"}.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm leading-relaxed">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <ul className="list-disc space-y-1 pl-4">
              <li>Closed months keep the amount already invoiced and paid.</li>
              <li>{forwardFrom ? <>The new rate starts from <b>{fmtDay(forwardFrom)}</b> (the first open day).</> : <>No open month is in this range, so only arrears are created.</>}</li>
              <li>The difference for the closed months becomes <b>arrears</b>, shown on the next invoice to add.</li>
              <li>The guards' extra pay for those months becomes <b>staff arrears</b> on the payroll page, to pay and mark paid.</li>
              <li>It needs approval (Workflow Manager → “Rate change in a closed month”).</li>
            </ul>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-semibold text-muted-foreground">Arrears (worked out from the saved attendance)</Label>
          {calcError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">Could not work out the arrears: {calcError}</div>
          ) : !lines ? (
            <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Working out the arrears…</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1 pr-2">Month</th>
                  <th className="py-1 pr-2 text-right">Invoice now</th>
                  <th className="py-1 pr-2 text-right">With new rate</th>
                  <th className="py-1 text-right">Arrears</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.period_start} className="border-t border-border">
                    <td className="py-1.5 pr-2">{fmtDay(l.period_start)} – {fmtDay(l.period_end)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{money(l.old_amount)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{money(l.new_amount)}</td>
                    <td className="py-1.5 text-right font-semibold tabular-nums">{money(l.amount)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-border font-semibold">
                  <td className="py-1.5" colSpan={3}>Total arrears (before GST)</td>
                  <td className="py-1.5 text-right tabular-nums">{money(total)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>

        {payLines && !calcError && (
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground">Staff arrears (worked out by payroll from the saved attendance)</Label>
            {payLines.length === 0 ? (
              <div className="rounded-lg border border-border p-2 text-sm text-muted-foreground">No extra pay is owed to staff for these months (a lower rate never recovers pay already given).</div>
            ) : (
              <details className="rounded-lg border border-border p-2 text-sm">
                <summary className="cursor-pointer font-medium">{payLines.length} people · gross {money(payTotal)} · take-home after EPF / ESIC {money(payNet)}</summary>
                <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-xs">
                  {payLines.map((l) => (
                    <li key={`${l.candidate_id}-${l.period_start}`} className="flex justify-between gap-2">
                      <span className="truncate">{l.employee_code ? `${l.employee_code} · ` : ""}{l.full_name} · {fmtDay(l.period_start)}</span>
                      <span className="tabular-nums">{money(l.amount)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="closed-rate-reason" className="text-xs font-semibold text-muted-foreground">Reason (required)</Label>
          <Textarea id="closed-rate-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Minimum wage revision notified from 1 Sep 2026; client letter dated 10 Dec" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="closed-rate-proof" className="text-xs font-semibold text-muted-foreground">Proof — client letter or wage notification (required)</Label>
          <label htmlFor="closed-rate-proof" className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm hover:bg-muted/50">
            <Paperclip className="h-4 w-4" /> {file ? file.name : "Choose a PDF or photo"}
          </label>
          <input id="closed-rate-proof" type="file" accept="application/pdf,image/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" data-no-confirm="true" disabled={busy || !lines || !payLines || !!calcError} onClick={() => void send()}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
            Send for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
