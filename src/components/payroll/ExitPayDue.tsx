import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bankDate } from "@/lib/bank-file";
import { todayIST } from "@/lib/contract-renewals";
import { EXIT_PAY_KEY, canProcessPayroll, dueText, fetchExitPayDue, markExitPaid, type ExitPayRow } from "@/lib/exit-pay";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

/** Payroll register: people who left and still have worked days without a processed payslip. Hidden when there is nobody. */
export function ExitPayDue() {
  const session = useHasSupabaseSession();
  const canEdit = useQuery({ queryKey: ["can-process-payroll"], enabled: session, staleTime: 5 * 60_000, queryFn: canProcessPayroll }).data === true;
  const today = todayIST();
  const [open, setOpen] = useState(false);
  const [paying, setPaying] = useState<ExitPayRow | null>(null);
  const q = useQuery({ queryKey: EXIT_PAY_KEY, enabled: session, queryFn: fetchExitPayDue, staleTime: 5 * 60_000, retry: 1 });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const late = rows.filter((r) => r.due_on < today).length;
  return (
    <section className="rounded-[var(--r-card)] bg-card ring-1 ring-border/50">
      <button type="button" data-panel="" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <Timer className={cn("h-5 w-5 shrink-0", late ? "text-destructive" : "text-amber-600")} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{rows.length} {rows.length === 1 ? "person" : "people"} left, last salary not processed{late ? ` · ${late} past the date` : ""}</span>
          <span className="block text-[12px] text-muted-foreground">Labour law: pay within 2 working days of the last day.</span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="divide-y border-t">
          {rows.map((r) => (
            <li key={r.candidate_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate font-medium">{r.name} · {r.code}</span>
                <span className="block truncate text-[12px] text-muted-foreground">{r.unit_code} {r.unit_name}{r.sites > 1 ? ` and ${r.sites - 1} more` : ""}</span>
              </span>
              <span className="text-[13px]">Last day {bankDate(r.last_day)} · {r.days_worked} {r.days_worked === 1 ? "day" : "days"} worked</span>
              <span className={cn("text-[13px] font-medium", r.due_on < today ? "text-destructive" : "text-amber-700 dark:text-amber-300")}>{dueText(r.due_on, today)}</span>
              <span className="flex gap-2">
                <Button asChild size="sm" variant="outline"><Link to="/admin/payroll/$unitId" params={{ unitId: r.unit_id }} search={{ start: r.period_start, end: r.period_end }}>Open payroll</Link></Button>
                {canEdit && <Button size="sm" variant="ghost" onClick={() => setPaying(r)}>Already paid</Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {paying && <PaidDialog row={paying} today={today} onClose={() => setPaying(null)} />}
    </section>
  );
}

function PaidDialog({ row, today, onClose }: { row: ExitPayRow; today: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [on, setOn] = useState(today);
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => markExitPaid(row.candidate_id, on, note),
    onSuccess: () => { toast.success("Noted as paid"); void qc.invalidateQueries({ queryKey: EXIT_PAY_KEY }); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{row.name}: already paid</DialogTitle>
          <DialogDescription>For a last salary paid outside Radiant. It only leaves this list; payroll does not change.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="exit-paid-on">Paid on</Label><Input id="exit-paid-on" type="date" max={today} value={on} onChange={(e) => setOn(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="exit-paid-how">How was it paid?</Label><Input id="exit-paid-how" value={note} placeholder="Bank transfer, reference number" onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!on || !note.trim() || save.isPending} onClick={() => save.mutate()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
