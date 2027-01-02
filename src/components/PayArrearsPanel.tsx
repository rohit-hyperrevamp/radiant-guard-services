import { ReadFailed } from "@/components/ReadFailed";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, Loader2, Plus, Undo2, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadCsv } from "@/lib/csv-export";
import { logActivity } from "@/lib/activity-log";
import type { PayArrearsRow } from "@/lib/rate-arrears";

export const PAY_ARREARS_QK = "employee-pay-arrears";
const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Staff arrears of this site from approved closed-month rate changes (earlier months than this period). */
export function usePayArrears(unitId: string) {
  return useQuery({
    queryKey: [PAY_ARREARS_QK, unitId],
    enabled: Boolean(unitId),
    queryFn: async (): Promise<PayArrearsRow[]> => {
      const { data, error } = await supabase.from("employee_pay_arrears" as never).select("*").eq("unit_id", unitId).order("period_start").order("employee_code");
      if (error) throw error;
      return (data ?? []) as unknown as PayArrearsRow[];
    },
  });
}

/**
 * "Arrears to pay" on the payroll page. Guard payroll is worked out from the contract only, so staff
 * arrears are paid as their own pay-out (bank batch / cash), recorded here with the date and the
 * payment reference — closed months' payslips are never changed.
 */
export function PayArrearsPanel({ unitId, periodStart, canPay }: { unitId: string; periodStart: string; canPay: boolean }) {
  const qc = useQueryClient();
  const q = usePayArrears(unitId);
  const [payOpen, setPayOpen] = useState(false);
  const [paidOn, setPaidOn] = useState(todayIst());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => (q.data ?? []).filter((r) => r.period_end < periodStart || r.status !== "paid"), [q.data, periodStart]);
  const pending = rows.filter((r) => r.status === "pending");
  const paid = rows.filter((r) => r.status === "paid");
  const added = rows.filter((r) => r.status === "added");
  if (q.error) return <ReadFailed className="rounded-xl border border-destructive/40 print:hidden" what="Staff arrears" onRetry={() => void q.refetch()} />;
  if (!pending.length && !paid.length && !added.length) return null;
  const sum = (list: PayArrearsRow[], k: "amount" | "net" | "deductions" | "employer") => list.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const refresh = () => void qc.invalidateQueries({ queryKey: [PAY_ARREARS_QK] });

  function exportSheet(list: PayArrearsRow[]) {
    const heads = Array.from(new Set(list.flatMap((r) => (r.heads ?? []).map((h) => `${h.side === "employer" ? "ER" : "Deduction"}: ${h.name}`))));
    const body = list.map((r) => {
      const byHead = new Map((r.heads ?? []).map((h) => [`${h.side === "employer" ? "ER" : "Deduction"}: ${h.name}`, h.amount]));
      const row: Record<string, unknown> = {
        "Employee code": r.employee_code, Name: r.full_name, "Month from": r.period_start, "Month to": r.period_end, Designation: r.role_label,
        "Paid gross (old rate)": r.old_gross, "Gross with new rate": r.new_gross, "Arrears gross": r.amount,
      };
      for (const h of heads) row[h] = byHead.get(h) ?? 0;
      Object.assign(row, { "Total deductions": r.deductions, "Take-home arrears": r.net, "Employer contributions": r.employer,
        Status: r.status === "paid" ? "Paid" : "To pay", "Paid on": r.paid_on ?? "", Reference: r.paid_note });
      return row;
    });
    downloadCsv(`staff-arrears-${unitId.slice(0, 8)}-${todayIst()}.csv`, body);
  }

  async function markPaid() {
    setBusy(true);
    const { data, error } = await supabase.rpc("pay_arrears_mark_paid" as never, { _ids: pending.map((r) => r.id), _paid_on: paidOn, _note: note.trim() } as never);
    setBusy(false);
    refresh();
    if (error) return toast.error(error.message);
    void logActivity({ module: "Payroll", action: "update", entityType: "employee_pay_arrears", entityId: unitId, entityLabel: "Staff arrears paid", details: { count: data, paid_on: paidOn, reference: note.trim(), net: sum(pending, "net") } });
    toast.success(`${String(data ?? pending.length)} arrears marked paid`);
    setPayOpen(false);
  }

  // The other way to pay: the difference goes on each person's next payslip as "Arrears" (one or the other).
  async function addToNextPayroll() {
    setBusy(true);
    const { data, error } = await supabase.rpc("pay_arrears_add_to_next_payroll" as never, { _ids: pending.map((r) => r.id) } as never);
    setBusy(false);
    refresh();
    if (error) return toast.error(error.message);
    void logActivity({ module: "Payroll", action: "update", entityType: "employee_pay_arrears", entityId: unitId, entityLabel: "Staff arrears added to next payroll", details: { count: data, gross: sum(pending, "amount") } });
    toast.success(`${String(data ?? pending.length)} arrears added to the next payroll`);
  }

  async function takeOffPayroll(list: PayArrearsRow[]) {
    const { error } = await supabase.rpc("pay_arrears_remove_from_payroll" as never, { _ids: list.map((r) => r.id) } as never);
    refresh();
    if (error) return toast.error(error.message);
    toast.success("Taken off the payroll — to pay again");
  }

  async function undo(r: PayArrearsRow) {
    const { error } = await supabase.rpc("pay_arrears_undo_paid" as never, { _id: r.id } as never);
    refresh();
    if (error) return toast.error(error.message);
    toast.success("Back to “to pay”");
  }

  return (
    <div data-testid="pay-arrears" className="space-y-2 print:hidden">
      {pending.length > 0 && (
        <div className="rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-amber-950 shadow-sm dark:bg-amber-500/15 dark:text-amber-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300" />
              Staff arrears to pay — {pending.length} {pending.length === 1 ? "line" : "lines"} · take-home {money(sum(pending, "net"))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => exportSheet(pending)}><Download className="mr-1.5 h-4 w-4" /> Arrears sheet</Button>
              {canPay && (
                <>
                  <Button size="sm" className="bg-amber-600 text-white hover:bg-amber-700" onClick={() => { setNote(""); setPaidOn(todayIst()); setPayOpen(true); }}>
                    <Wallet className="mr-1.5 h-4 w-4" /> Paid separately
                  </Button>
                  <Button size="sm" variant="outline" data-no-confirm="true" disabled={busy} className="border-amber-600 bg-white/70 dark:bg-black/20" onClick={() => void addToNextPayroll()}>
                    <Plus className="mr-1.5 h-4 w-4" /> Add to next payroll
                  </Button>
                </>
              )}
            </div>
          </div>
          <p className="mt-1 text-xs opacity-80">
            A higher rate was approved for months already closed. Those payslips stay as they are. Pay the difference ONE way:
            separately now (download the sheet, pay, then mark paid) or add it to the next payroll as “Arrears” on each payslip
            (gross {money(sum(pending, "amount"))}, deductions {money(sum(pending, "deductions"))}, employer {money(sum(pending, "employer"))}).
          </p>
          <div className="mt-2 max-h-60 divide-y divide-amber-500/30 overflow-y-auto rounded-lg border border-amber-500/40 bg-white/70 dark:bg-black/20">
            {pending.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                <div className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{r.employee_code ? `${r.employee_code} · ` : ""}{r.full_name}</span>
                  <span className="text-xs opacity-75"> · {day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""}</span>
                </div>
                <div className="text-xs tabular-nums opacity-75">gross {money(r.amount)}</div>
                <div className="font-semibold tabular-nums">{money(r.net)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {added.length > 0 && (
        <div className="rounded-xl border border-sky-500/50 bg-sky-50 p-3 text-sky-950 dark:bg-sky-500/10 dark:text-sky-100">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /> Staff arrears added to the payroll — {added.length} · gross {money(sum(added, "amount"))}</span>
            {canPay && <Button size="sm" variant="ghost" onClick={() => void takeOffPayroll(added)}><Undo2 className="mr-1 h-4 w-4" /> Take off</Button>}
          </div>
          <div className="mt-1 text-xs opacity-80">Each person gets their own “Arrears” line on their payslip, paid with that payroll.</div>
          <div className="mt-2 max-h-60 divide-y divide-sky-500/30 overflow-y-auto rounded-lg border border-sky-500/40 bg-white/70 dark:bg-black/20">
            {added.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                <div className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{r.employee_code ? `${r.employee_code} · ` : ""}{r.full_name}</span>
                  <span className="text-xs opacity-75"> · for {day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""} · on payroll {day(r.added_period_start)} – {day(r.added_period_end)}</span>
                </div>
                <div className="font-semibold tabular-nums">{money(r.amount)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {paid.length > 0 && (
        <details className="rounded-xl border border-emerald-500/50 bg-emerald-50 p-3 text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-100">
          <summary className="flex cursor-pointer items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" /> Staff arrears paid — {paid.length} · {money(sum(paid, "net"))}</summary>
          <div className="mt-2 flex justify-end"><Button size="sm" variant="outline" onClick={() => exportSheet(paid)}><Download className="mr-1.5 h-4 w-4" /> Paid sheet</Button></div>
          {paid.map((r) => (
            <div key={r.id} className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="flex-1 truncate">{r.employee_code ? `${r.employee_code} · ` : ""}{r.full_name} · {day(r.period_start)} – {day(r.period_end)} — paid {day(r.paid_on)} ({r.paid_note})</span>
              <span className="font-semibold tabular-nums">{money(r.net)}</span>
              {canPay && <Button size="sm" variant="ghost" onClick={() => void undo(r)}><Undo2 className="mr-1 h-4 w-4" /> Undo</Button>}
            </div>
          ))}
        </details>
      )}

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark staff arrears paid</DialogTitle>
            <DialogDescription>{pending.length} lines, take-home {money(sum(pending, "net"))}. Record when and how they were paid.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-arrears-date" className="text-xs font-semibold text-muted-foreground">Paid on</Label>
              <Input id="pay-arrears-date" type="date" max={todayIst()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-arrears-ref" className="text-xs font-semibold text-muted-foreground">Payment reference</Label>
              <Input id="pay-arrears-ref" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bank batch 14-Dec / UTR / cash voucher no." />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button type="button" data-no-confirm="true" disabled={busy || !note.trim() || !paidOn} onClick={() => void markPaid()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Wallet className="mr-1.5 h-4 w-4" />} Mark paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
