import { supabase } from "@/integrations/supabase/client";
import { resolveContractDesignation } from "@/lib/designation-match";
import { payrollRateSegmentsWith, type RateRevisionRow } from "@/lib/rate-revisions";
import { normShift } from "@/lib/shift-resources";

/**
 * Role switch "Weekly off (WO) is paid" (owner 28-Dec): one for billing (invoice), one for salary (payroll), both off
 * until turned on, dated with the rate. The contract-wide switch (wo_as_present) still covers every role on both sides.
 * Payroll and the invoice read it from the role they price with; screens that only count duties read it here.
 */
export type WeeklyOffSide = "salary" | "billing";
export const WEEKLY_OFF_COLUMN: Record<WeeklyOffSide, "salary_wo_paid" | "billing_wo_paid"> = { salary: "salary_wo_paid", billing: "billing_wo_paid" };
export type WeeklyOffRule = { designationId: string; shift: number; from: string; to: string; paid: boolean };
type Row = Record<string, unknown>;

/** What each role's rate says on each day of the period, for one side. */
export function weeklyOffRules(resources: Row[], revisions: RateRevisionRow[], start: string, end: string, side: WeeklyOffSide): WeeklyOffRule[] {
  const column = WEEKLY_OFF_COLUMN[side];
  if (!resources.some((r) => r[column] === true) && !revisions.some((r) => (r as Row)[column] === true)) return [];
  const segments = payrollRateSegmentsWith(resources, revisions, start, end);
  return resources.flatMap((r) => (segments.get(String(r.id)) ?? []).map((s) => ({
    designationId: String(r.designation_id ?? ""), shift: normShift(Number(s.values.shift_hours)), from: s.from, to: s.to, paid: s.values[column] === true,
  })));
}

/** Is a weekly off paid for this line on this day? Same role choice as payroll: the duty length, else the designation's first role. */
export function weeklyOffPaidOn(rules: WeeklyOffRule[], designationId: string | null | undefined, shift: number | null | undefined, date: string, nameOf?: (id: string) => string | undefined): boolean {
  if (!rules.length || !designationId) return false;
  const did = nameOf ? resolveContractDesignation(designationId, new Set(rules.map((r) => r.designationId)), nameOf) : designationId;
  const mine = rules.filter((r) => r.designationId === did && date >= r.from && date <= r.to);
  return (mine.find((r) => r.shift === Number(shift)) ?? mine[0])?.paid === true;
}

/** A contract's rules for a period (attendance sheet, corrections). */
export async function fetchWeeklyOffRules(contractId: string, start: string, end: string, side: WeeklyOffSide): Promise<WeeklyOffRule[]> {
  const { data, error } = await supabase.from("contract_resources")
    .select("id, designation_id, shift_hours, billing_wo_paid, salary_wo_paid, contract_rate_revisions(resource_id, status, effective_from, effective_to, shift_hours, billing_wo_paid, salary_wo_paid)" as "id")
    .eq("contract_id", contractId).order("sort_order");
  if (error) throw error;
  const rows = (data ?? []) as unknown as (Row & { contract_rate_revisions?: RateRevisionRow[] | null })[];
  return weeklyOffRules(rows, rows.flatMap((r) => r.contract_rate_revisions ?? []), start, end, side);
}
