// "Ask to reopen": approved attendance / payroll, a generated invoice or a saved payment go back only with a
// reason and leadership's approval (workflow period_reopen). An approver does it at once, still with a reason.
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PENDING_QK } from "@/components/PendingTracker";
import { errorText } from "@/lib/form-copy";
import { findPendingReopen, reopenOpens, type ReopenState, type ReopenTarget } from "@/lib/period-reopen";

export const REOPEN_QK = "period-reopen-state";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function useReopenState(unitId: string | null | undefined) {
  return useQuery({
    queryKey: [REOPEN_QK, unitId],
    enabled: !!unitId,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    // While a request waits, the page notices the decision by itself.
    refetchInterval: (q) => ((q.state.data as ReopenState | undefined)?.pending.length ? 20_000 : false),
    queryFn: async (): Promise<ReopenState> => {
      const { data, error } = await db.rpc("period_reopen_state", { _unit: unitId });
      if (error) throw error;
      return data as ReopenState;
    },
  });
}

export function ReopenRequest({ target, unitId, start, end, invoiceNo, paymentId, finalInvoiceId, label, trigger, onDone }: {
  target: ReopenTarget;
  unitId: string | null | undefined;
  start?: string | null;
  end?: string | null;
  invoiceNo?: string | null;
  paymentId?: string | null;
  /** Only this invoice (state-wise bundles); without it every part of the site's invoice opens. */
  finalInvoiceId?: string | null;
  /** What is being undone, e.g. "₹1,000.00 received on 24 Dec". */
  label?: string;
  trigger?: (open: () => void) => ReactNode;
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  const { data: state } = useReopenState(unitId);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const waiting = findPendingReopen(state, target, { start, end, paymentId, invoiceId: finalInvoiceId });
  const direct = !!state?.direct;
  const noun = target === "payment" ? "payment" : target;
  const verb = target === "payment" ? "undo" : "reopen";

  if (waiting) {
    return (
      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
        title={waiting.by ? `Asked by ${waiting.by}` : undefined}>
        <Clock3 className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{target === "payment" ? "Undo" : "Reopen"} asked — waiting for leadership</span>
      </span>
    );
  }

  const submit = async () => {
    setBusy(true);
    try {
      const { data, error } = await db.rpc("period_reopen_request", {
        _target: target, _unit: unitId, _start: start ?? null, _end: end ?? null, _reason: reason.trim(), _payment: paymentId ?? null, _invoice: finalInvoiceId ?? null,
      });
      if (error) throw error;
      toast.success(data === "done"
        ? target === "payment" ? "Payment undone" : `${noun[0].toUpperCase()}${noun.slice(1)} reopened`
        : "Sent to leadership — you will be told when they decide");
      setOpen(false);
      setReason("");
      void qc.invalidateQueries({ queryKey: PENDING_QK });
      await qc.invalidateQueries();
      onDone?.();
    } catch (e) {
      toast.error(errorText(e, `Could not ${verb} this ${noun}`));
    } finally {
      setBusy(false);
    }
  };

  const opens = reopenOpens(target, invoiceNo);
  return (
    <>
      {trigger ? trigger(() => setOpen(true)) : (
        <Button size="sm" variant="outline" disabled={!state} onClick={() => setOpen(true)}>
          <RotateCcw className="mr-1.5 h-4 w-4" /> {direct ? "Reopen" : "Ask to reopen"}
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{target === "payment" ? "Undo this payment?" : `Reopen this ${noun}?`}</DialogTitle>
            <DialogDescription>
              {label ? `${label}. ` : ""}
              {direct ? "It happens at once and is recorded with your reason." : "Leadership gets your reason and decides. Nothing changes until they approve."}
            </DialogDescription>
          </DialogHeader>
          {opens.length > 1 ? (
            <ol className="space-y-1.5 rounded-xl border border-border/60 p-3 text-sm" aria-label="Opens in this order">
              {opens.map((s, i) => (
                <li key={s} className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold tabular-nums">{i + 1}</span>{s}
                </li>
              ))}
            </ol>
          ) : null}
          <div className="grid gap-1.5">
            <label htmlFor="reopen-why" className="text-sm font-medium">Reason (required)</label>
            <Textarea id="reopen-why" rows={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What is wrong and needs to change" />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={busy || reason.trim().length < 5} onClick={() => void submit()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              {direct ? (target === "payment" ? "Undo payment" : "Reopen") : "Send to leadership"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
