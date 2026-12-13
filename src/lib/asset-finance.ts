/**
 * Assets (company properties, their loans and expenses): the small pure rules the
 * hub, Asset Inventory, Loan Manager and Expense Manager pages share, so every page
 * reads the same "closing soon", "overdue", month and financial-year figures.
 * Loan repayment maths mirrors `asset_record_loan_payment` in the database.
 */

export type LoanLike = {
  sanctioned_amount: number | null;
  outstanding_amount: number | null;
  emi_amount?: number | null;
  start_date?: string | null;
  end_date: string | null;
  status: string;
  enabled?: boolean;
};

export type LoanStateKey = "active" | "closing" | "overdue" | "closed" | "default" | "off";

export const LOAN_STATE_LABEL: Record<LoanStateKey, string> = {
  active: "Running",
  closing: "Closing soon",
  overdue: "Past end date",
  closed: "Closed",
  default: "In default",
  off: "Switched off",
};

/** Days from `from` to `to` (both YYYY-MM-DD), India calendar dates, no time zone drift. */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/**
 * One state per loan for tabs, pills and the hub:
 * switched off → off; status closed/default win; an end date already passed with money
 * still outstanding → overdue; ending within `soonDays` → closing; else running.
 */
export function loanState(loan: LoanLike, today: string, soonDays = 90): LoanStateKey {
  if (loan.enabled === false) return "off";
  if (loan.status === "closed") return "closed";
  if (loan.status === "default") return "default";
  if (loan.end_date) {
    const d = daysBetween(today, loan.end_date);
    if (d < 0 && (loan.outstanding_amount ?? 1) > 0) return "overdue";
    if (d >= 0 && d <= soonDays) return "closing";
  }
  return "active";
}

/** Share of the sanctioned amount already repaid, 0–1 (null when unknown). */
export function repaidShare(loan: Pick<LoanLike, "sanctioned_amount" | "outstanding_amount">): number | null {
  const s = Number(loan.sanctioned_amount ?? 0);
  if (!(s > 0) || loan.outstanding_amount == null) return null;
  return Math.min(1, Math.max(0, (s - Number(loan.outstanding_amount)) / s));
}

function lastDayOfMonth(y: number, m0: number) {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
}
const pad = (n: number) => String(n).padStart(2, "0");

/** Add whole months to a YYYY-MM-DD date, keeping the day (clamped to the month's last day). */
export function addMonths(date: string, months: number): string {
  const y = +date.slice(0, 4);
  const m0 = +date.slice(5, 7) - 1 + months;
  const ty = y + Math.floor(m0 / 12);
  const tm = ((m0 % 12) + 12) % 12;
  const d = Math.min(+date.slice(8, 10), lastDayOfMonth(ty, tm));
  return `${ty}-${pad(tm + 1)}-${pad(d)}`;
}

/**
 * Next EMI date on or after `today`: the loan's start day-of-month (first EMI one month
 * after the start date), never after the end date. Null for closed loans or no start date.
 */
export function nextEmiDate(loan: LoanLike, today: string): string | null {
  if (!loan.start_date || loan.status === "closed" || loan.enabled === false) return null;
  if ((loan.outstanding_amount ?? 1) <= 0) return null;
  let k = 1;
  // Jump close to today first so very old loans don't loop for years.
  const months = (+today.slice(0, 4) - +loan.start_date.slice(0, 4)) * 12 + (+today.slice(5, 7) - +loan.start_date.slice(5, 7));
  if (months > 1) k = months - 1;
  for (let i = 0; i < 4; i++, k++) {
    const due = addMonths(loan.start_date, k);
    if (due >= today) return loan.end_date && due > loan.end_date ? null : due;
  }
  return null;
}

/** End date from start + tenure (months), when the form leaves the end date blank. */
export function endDateFromTenure(start: string | null, tenureMonths: number | null): string | null {
  if (!start || !tenureMonths || tenureMonths <= 0) return null;
  return addMonths(start, tenureMonths);
}

/** Problems with a loan form, in plain words (empty = fine). */
export function loanFormProblems(f: {
  property_id: string;
  lender_name: string;
  sanctioned_amount: number | null;
  outstanding_amount: number | null;
  emi_amount: number | null;
  interest_rate: number | null;
  start_date: string | null;
  end_date: string | null;
}): string[] {
  const out: string[] = [];
  if (!f.property_id) out.push("Choose the property.");
  if (!f.lender_name.trim()) out.push("Enter the lender's name.");
  for (const [label, v] of [
    ["Sanctioned amount", f.sanctioned_amount],
    ["Outstanding amount", f.outstanding_amount],
    ["EMI", f.emi_amount],
    ["Interest rate", f.interest_rate],
  ] as const)
    if (v != null && v < 0) out.push(`${label} cannot be negative.`);
  if (f.interest_rate != null && f.interest_rate > 100) out.push("Interest rate looks wrong (over 100%).");
  if (f.sanctioned_amount != null && f.outstanding_amount != null && f.outstanding_amount > f.sanctioned_amount)
    out.push("Outstanding is more than the sanctioned amount.");
  if (f.start_date && f.end_date && f.end_date < f.start_date) out.push("End date is before the start date.");
  return out;
}

/** Split of one repayment, exactly as `asset_record_loan_payment` does it. */
export function paymentSplit(
  amount: number,
  principal: number | null,
  interest: number | null,
): { principal: number; interest: number } | { error: string } {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (!(amount > 0)) return { error: "Enter the amount paid." };
  const i = r2(interest ?? (principal == null ? 0 : amount - principal));
  const p = r2(principal ?? amount - i);
  if (p < 0 || i < 0 || Math.abs(p + i - r2(amount)) > 0.001)
    return { error: "Principal and interest must add up to the amount paid." };
  return { principal: p, interest: i };
}

/** Outstanding after a repayment (null when the loan has no amounts recorded). */
export function outstandingAfter(
  loan: Pick<LoanLike, "sanctioned_amount" | "outstanding_amount">,
  principal: number,
): number | null {
  const base = loan.outstanding_amount ?? loan.sanctioned_amount;
  if (base == null) return null;
  return Math.round((Number(base) - principal) * 100) / 100;
}

/** First day of the India month for `today` (YYYY-MM-DD). */
export function monthStart(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

/** First day of the Indian financial year (1 April) that `today` falls in. */
export function financialYearStart(today: string): string {
  const y = +today.slice(0, 4);
  return +today.slice(5, 7) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
}

/** "FY 2026-27" label for the financial year starting on `fyStart`. */
export function financialYearLabel(fyStart: string): string {
  const y = +fyStart.slice(0, 4);
  return `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

export type ExpenseLike = { expense_date: string; amount: number; category: string; enabled?: boolean };

/** Month and financial-year spend (switched-off entries excluded) plus the month's category mix. */
export function expenseTotals(expenses: ExpenseLike[], today: string) {
  const ms = monthStart(today);
  const fy = financialYearStart(today);
  let month = 0;
  let year = 0;
  let monthCount = 0;
  const byCategory = new Map<string, number>();
  for (const e of expenses) {
    if (e.enabled === false || e.expense_date > today) continue;
    const amt = Number(e.amount) || 0;
    if (e.expense_date >= fy) year += amt;
    if (e.expense_date >= ms) {
      month += amt;
      monthCount += 1;
      const k = e.category || "Other";
      byCategory.set(k, (byCategory.get(k) ?? 0) + amt);
    }
  }
  return {
    month,
    year,
    monthCount,
    byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]),
  };
}

/** "A-101 · Riverside Villa" — house number first, nickname after. */
export function propertyLabel(p: { house_number?: string | null; name?: string | null } | null | undefined): string {
  if (!p) return "Unknown property";
  const parts = [p.house_number?.trim(), p.name?.trim()].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Unnamed property";
}

export const rupee = (n: number | null | undefined) =>
  n == null || !Number.isFinite(Number(n)) ? "—" : `₹${Math.round(Number(n)).toLocaleString("en-IN")}`;
