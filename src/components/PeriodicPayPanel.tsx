import { ReadFailed } from "@/components/ReadFailed";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, CheckCircle2, Download, Loader2, Undo2, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadCsv } from "@/lib/csv-export";
import { fetchAllPages } from "@/lib/supabase-batch";
import { logActivity } from "@/lib/activity-log";
import { PAYOUT_LABEL, payoutCycleOf, type PayoutCycle } from "@/lib/salary-structure";

const QK = "salary-periodic-pay";
const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

type SnapshotRow = {
  payroll_run_id: string;
  candidate_id: string;
  version: number;
  employee_code: string | null;
  full_name: string | null;
  deferred: { name: string; amount: number; payout: PayoutCycle; held?: boolean; paidCycle?: { start: string; end: string; label: string } }[] | null;
  payroll_runs: { period_end: string } | null;
};
type PaidRow = { id: string; candidate_id: string; line_name: string; payout: PayoutCycle; cycle_start: string; cycle_end: string; amount: number; paid_on: string; paid_note: string };

export type PeriodicLine = {
  key: string;
  candidateId: string;
  employeeCode: string;
  name: string;
  line: string;
  payout: PayoutCycle;
  cycleStart: string;
  cycleEnd: string;
  cycleLabel: string;
  months: number;
  amount: number;
  paid: PaidRow | null;
};

/** Sum each person's periodic salary lines per cycle from the latest processed payslip of every run. */
export function groupPeriodicLines(snapshots: SnapshotRow[], paid: PaidRow[]): PeriodicLine[] {
  const latest = new Map<string, SnapshotRow>();
  for (const s of snapshots) {
    const k = `${s.payroll_run_id}|${s.candidate_id}`;
    const prev = latest.get(k);
    if (!prev || Number(s.version) > Number(prev.version)) latest.set(k, s);
  }
  const out = new Map<string, PeriodicLine>();
  const inPayroll: PaidRow[] = [];
  for (const s of latest.values()) {
    const end = s.payroll_runs?.period_end;
    if (!end) continue;
    for (const d of s.deferred ?? []) {
      if (d?.paidCycle) {
        inPayroll.push({ id: `payroll-${s.payroll_run_id}-${d.name}`, candidate_id: s.candidate_id, line_name: d.name, payout: d.payout, cycle_start: d.paidCycle.start, cycle_end: d.paidCycle.end, amount: Number(d.amount) || 0, paid_on: end, paid_note: "Paid in payroll" });
        continue;
      }
      if (!d || d.payout === "monthly" || !(Number(d.amount) > 0)) continue;
      const c = payoutCycleOf(end, d.payout);
      const key = `${s.candidate_id}|${d.name}|${c.start}`;
      const row = out.get(key) ?? {
        key, candidateId: s.candidate_id, employeeCode: s.employee_code ?? "", name: s.full_name ?? "",
        line: d.name, payout: d.payout, cycleStart: c.start, cycleEnd: c.end, cycleLabel: c.label, months: 0, amount: 0, paid: null,
      };
      row.months += 1;
      row.amount = Math.round((row.amount + Number(d.amount)) * 100) / 100;
      out.set(key, row);
    }
  }
  const payments = new Map<string, PaidRow[]>();
  for (const p of [...inPayroll, ...paid]) {
    const k = `${p.candidate_id}|${p.line_name}|${p.cycle_start}`;
    payments.set(k, [...(payments.get(k) ?? []), p]);
  }
  for (const [k, list] of payments) {
    const r = out.get(k);
    if (!r) continue;
    const given = Math.round(list.reduce((s, p) => s + Number(p.amount), 0) * 100) / 100;
    const left = Math.round((r.amount - given) * 100) / 100;
    r.paid = list[list.length - 1];
    // Paid early and more built up since: the balance is still owed.
    if (left >= 1) {
      r.amount = given;
      out.set(`${k}|left`, { ...r, key: `${k}|left`, amount: left, paid: null });
    }
  }
  return [...out.values()].sort((a, b) => a.cycleStart.localeCompare(b.cycleStart) || a.employeeCode.localeCompare(b.employeeCode) || a.line.localeCompare(b.line));
}

/**
 * "Periodic salary" on the payroll page: salary-structure lines paid quarterly / half-yearly /
 * yearly (e.g. bonus). Each processed month keeps its earned share on the payslip snapshot; at the
 * end of the cycle the total is paid as its own pay-out and recorded here (date + reference).
 */
export function PeriodicPayPanel({ unitId, periodEnd, canPay }: { unitId: string; periodEnd: string; canPay: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [QK, unitId],
    enabled: Boolean(unitId),
    queryFn: async () => {
      // Every payslip version, also those with nothing held: an amendment that removed the line must win.
      const [snaps, paid] = await Promise.all([
        fetchAllPages<SnapshotRow>((a, b) => supabase
          .from("payroll_run_snapshots" as never)
          .select("payroll_run_id,candidate_id,version,employee_code,full_name,deferred,payroll_runs(period_end)")
          .eq("unit_id", unitId).order("id").range(a, b)),
        fetchAllPages<PaidRow>((a, b) => supabase.from("salary_deferred_payouts" as never).select("*").eq("unit_id", unitId).order("id").range(a, b)),
      ]);
      return groupPeriodicLines(snaps, paid);
    },
  });
  const [payList, setPayList] = useState<PeriodicLine[] | null>(null);
  const [paidOn, setPaidOn] = useState(todayIst());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const lines = useMemo(() => q.data ?? [], [q.data]);
  const due = lines.filter((l) => !l.paid && l.cycleEnd <= periodEnd);
  const running = lines.filter((l) => !l.paid && l.cycleEnd > periodEnd);
  const paid = lines.filter((l) => l.paid);
  if (q.error) return <ReadFailed className="rounded-xl border border-destructive/40 print:hidden" what="Salary paid later (bonus and similar)" onRetry={() => void q.refetch()} />;
  if (!lines.length) return null;
  const sum = (list: PeriodicLine[]) => list.reduce((s, l) => s + l.amount, 0);

  function exportSheet(list: PeriodicLine[], label: string) {
    downloadCsv(`periodic-salary-${label}-${unitId.slice(0, 8)}-${todayIst()}.csv`, list.map((l) => ({
      "Employee code": l.employeeCode, Name: l.name, Line: l.line, Paid: PAYOUT_LABEL[l.payout], Cycle: l.cycleLabel,
      "Months processed": l.months, Amount: l.amount, Status: l.paid ? "Paid" : l.cycleEnd <= periodEnd ? "Due" : "Building up",
      "Paid on": l.paid?.paid_on ?? "", Reference: l.paid?.paid_note ?? "",
    })));
  }

  async function markPaid() {
    if (!payList?.length) return;
    setBusy(true);
    const { error } = await supabase.from("salary_deferred_payouts" as never).insert(payList.map((l) => ({
      unit_id: unitId, candidate_id: l.candidateId, line_name: l.line, payout: l.payout,
      cycle_start: l.cycleStart, cycle_end: l.cycleEnd, amount: l.amount, paid_on: paidOn, paid_note: note.trim(),
    })) as never);
    setBusy(false);
    void qc.invalidateQueries({ queryKey: [QK] });
    if (error) return toast.error(error.message);
    void logActivity({ module: "Payroll", action: "update", entityType: "salary_deferred_payouts", entityId: unitId, entityLabel: "Periodic salary paid", details: { count: payList.length, paid_on: paidOn, reference: note.trim(), amount: sum(payList) } });
    toast.success(`${payList.length} periodic ${payList.length === 1 ? "line" : "lines"} marked paid`);
    setPayList(null);
  }

  async function undo(l: PeriodicLine) {
    if (!l.paid) return;
    const { error } = await supabase.from("salary_deferred_payouts" as never).delete().eq("id", l.paid.id);
    void qc.invalidateQueries({ queryKey: [QK] });
    if (error) return toast.error(error.message);
    toast.success("Back to “due”");
  }

  const row = (l: PeriodicLine, action?: React.ReactNode) => (
    <div key={l.key} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
      <div className="min-w-0 flex-1 truncate">
        <span className="font-medium">{l.employeeCode ? `${l.employeeCode} · ` : ""}{l.name}</span>
        <span className="text-xs text-muted-foreground"> · {l.line} · {PAYOUT_LABEL[l.payout]} {l.cycleLabel} · {l.months} {l.months === 1 ? "month" : "months"}</span>
      </div>
      <div className="font-semibold tabular-nums">{money(l.amount)}</div>
      {action}
    </div>
  );
  const open = (list: PeriodicLine[]) => { setNote(""); setPaidOn(todayIst()); setPayList(list); };

  return (
    <div data-testid="periodic-pay" className="space-y-2 print:hidden">
      <div className="rounded-xl border border-sky-500/50 bg-sky-50 p-3 text-sky-950 dark:bg-sky-500/10 dark:text-sky-100">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <CalendarClock className="h-4 w-4" />
            Periodic salary — {due.length ? `${due.length} due · ${money(sum(due))}` : "nothing due yet"}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => exportSheet([...due, ...running], "open")}><Download className="mr-1.5 h-4 w-4" /> Sheet</Button>
            {canPay && due.length > 0 && (
              <Button size="sm" onClick={() => open(due)}><Wallet className="mr-1.5 h-4 w-4" /> Mark due paid</Button>
            )}
          </div>
        </div>
        <p className="mt-1 text-xs opacity-80">
          Salary lines set to quarterly, half-yearly or yearly in the designation's salary structure. They are not on the monthly payslip;
          each processed month adds its earned share here, and the total is paid at the end of the cycle (financial year).
        </p>
        {due.length > 0 && (
          <div className="mt-2 max-h-60 divide-y divide-sky-500/20 overflow-y-auto rounded-lg border border-sky-500/30 bg-white/70 dark:bg-black/20">
            {due.map((l) => row(l))}
          </div>
        )}
        {running.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer text-xs font-semibold">Building up — {running.length} · {money(sum(running))} (pay early, e.g. full &amp; final)</summary>
            <div className="mt-1 max-h-60 divide-y divide-sky-500/20 overflow-y-auto rounded-lg border border-sky-500/30 bg-white/70 dark:bg-black/20">
              {running.map((l) => row(l, canPay ? <Button size="sm" variant="ghost" onClick={() => open([l])}>Pay now</Button> : null))}
            </div>
          </details>
        )}
      </div>

      {paid.length > 0 && (
        <details className="rounded-xl border border-emerald-500/50 bg-emerald-50 p-3 text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-100">
          <summary className="flex cursor-pointer items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" /> Periodic salary paid — {paid.length} · {money(sum(paid))}</summary>
          <div className="mt-2 flex justify-end"><Button size="sm" variant="outline" onClick={() => exportSheet(paid, "paid")}><Download className="mr-1.5 h-4 w-4" /> Paid sheet</Button></div>
          {paid.map((l) => row(l, (
            <>
              <span className="text-xs opacity-75">paid {l.paid?.paid_on} ({l.paid?.paid_note})</span>
              {canPay && !l.paid?.id.startsWith("payroll-") && <Button size="sm" variant="ghost" onClick={() => void undo(l)}><Undo2 className="mr-1 h-4 w-4" /> Undo</Button>}
            </>
          )))}
        </details>
      )}

      <Dialog open={!!payList} onOpenChange={(o) => !o && setPayList(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark periodic salary paid</DialogTitle>
            <DialogDescription>{payList?.length ?? 0} {payList?.length === 1 ? "line" : "lines"}, {money(sum(payList ?? []))}. Record when and how it was paid.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="periodic-paid-on" className="text-xs font-semibold text-muted-foreground">Paid on</Label>
              <Input id="periodic-paid-on" type="date" max={todayIst()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="periodic-ref" className="text-xs font-semibold text-muted-foreground">Payment reference</Label>
              <Input id="periodic-ref" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bank batch / UTR / cash voucher no." />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPayList(null)}>Cancel</Button>
            <Button type="button" data-no-confirm="true" disabled={busy || !note.trim() || !paidOn} onClick={() => void markPaid()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Wallet className="mr-1.5 h-4 w-4" />} Mark paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
