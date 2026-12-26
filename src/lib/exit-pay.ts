import { supabase } from "@/integrations/supabase/client";
import { bankDate } from "@/lib/bank-file";

/** People who left in the last 45 days with worked days and no processed payslip (exit_pay_due). */
export type ExitPayRow = {
  candidate_id: string; code: string | null; name: string; last_day: string; due_on: string; days_worked: number;
  unit_id: string; unit_code: string | null; unit_name: string | null; sites: number;
  /** Pay period of the last day, for the payroll link. */
  period_start: string; period_end: string;
};
export const EXIT_PAY_KEY = ["exit-pay-due"] as const;

export async function fetchExitPayDue(): Promise<ExitPayRow[]> {
  const { data, error } = await supabase.rpc("exit_pay_due" as never);
  if (error) throw new Error(error.message);
  return (data ?? []) as ExitPayRow[];
}
export async function canProcessPayroll(): Promise<boolean> {
  const { data, error } = await supabase.rpc("current_user_can_process_payroll" as never);
  if (error) throw new Error(error.message);
  return data === true;
}
export async function markExitPaid(candidate: string, paidOn: string, note: string): Promise<void> {
  const { error } = await supabase.rpc("exit_pay_mark_paid" as never, { _candidate: candidate, _paid_on: paidOn, _note: note } as never);
  if (error) throw new Error(error.message);
}
/** "Due today" / "Due by 29-Dec-2026" / "3 days late". */
export function dueText(due: string, today: string): string {
  if (due === today) return "Due today";
  if (due > today) return `Due by ${bankDate(due)}`;
  const n = Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
  return `${n} ${n === 1 ? "day" : "days"} late`;
}
