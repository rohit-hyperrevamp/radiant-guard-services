/**
 * Salary structure = the payroll side of a contract role, kept beside the billing
 * side on the same saved lines. Each line may carry an optional `salary` rule:
 *
 *   absent / "same"  → payroll uses the billing line (today's behaviour)
 *   "off"            → billed, not part of the monthly salary
 *   "formula"        → payroll uses its own formula (e.g. bonus 30% of basic+da)
 *   "fixed"          → payroll uses its own fixed amount
 *
 * `value` is the monthly salary amount the editor worked out when the role was
 * saved (earnings are paid from saved amounts, like billing). Invoices never read
 * any of this — billing stays exactly the saved line.
 */
export type SalaryMode = "same" | "off" | "formula" | "fixed";

export type SalaryRule = {
  mode: SalaryMode;
  /** Own formula ("formula" mode), same variables as the billing formulas. */
  formula?: string | null;
  /** Own fixed monthly amount ("fixed" mode). */
  amount?: number | null;
  /** Monthly salary amount worked out on save (earnings). */
  value?: number | null;
  /** The billing amount of the line when `value` was worked out. */
  billed?: number | null;
};

type LineLike = {
  name?: string;
  amount?: number | string | null;
  calcType?: string;
  percentage?: number;
  baseComponents?: unknown;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  roundOff?: boolean;
  unroundedAmount?: number | null;
  contractOverride?: boolean;
  fixedCalcMethod?: string;
  salary?: SalaryRule | null;
};

const MODES: SalaryMode[] = ["same", "off", "formula", "fixed"];

export function salaryRuleOf(line: { salary?: unknown } | null | undefined): SalaryRule {
  const raw = (line?.salary ?? null) as Partial<SalaryRule> | null;
  if (!raw || typeof raw !== "object" || !MODES.includes(raw.mode as SalaryMode))
    return { mode: "same" };
  const rule: SalaryRule = { mode: raw.mode as SalaryMode };
  if (rule.mode === "formula") rule.formula = String(raw.formula ?? "").trim() || null;
  if (rule.mode === "fixed") rule.amount = Number(raw.amount) || 0;
  if (raw.value != null && Number.isFinite(Number(raw.value))) rule.value = Number(raw.value);
  if (raw.billed != null && Number.isFinite(Number(raw.billed))) rule.billed = Number(raw.billed);
  // A formula rule with no formula is the same as billing.
  if (rule.mode === "formula" && !rule.formula)
    return { mode: "same", value: rule.value, billed: rule.billed };
  return rule;
}

/** True when the line pays differently from how it bills. */
export function salaryDiffers(line: { salary?: unknown }): boolean {
  return salaryRuleOf(line).mode !== "same";
}

export function anySalaryOverride(lists: ({ salary?: unknown }[] | null | undefined)[]): boolean {
  return lists.some((l) => (l ?? []).some(salaryDiffers));
}

/** The line as a fixed amount (no formula, no percentage, no rounding left to do). */
export function asFixedLine<T extends LineLike>(line: T, amount: number): T {
  return {
    ...line,
    calcType: "fixed",
    percentage: 0,
    baseComponents: [],
    formulaMode: null,
    formulaExpression: null,
    amount: Math.round((Number(amount) || 0) * 100) / 100,
    roundOff: false,
    unroundedAmount: null,
    contractOverride: true,
    fixedCalcMethod: line.fixedCalcMethod === "per_duty" ? line.fixedCalcMethod : "flat",
  };
}

/** The line with its salary formula in place of the billing formula. */
export function asFormulaLine<T extends LineLike>(line: T, formula: string): T {
  return { ...line, formulaMode: "advanced", formulaExpression: formula, contractOverride: false };
}

/**
 * The payroll copy of one saved line, or null when it is not part of salary.
 * `earning` lines take the saved monthly `value` (payroll pays earnings from
 * amounts); deductions and contributions keep their formula so payroll works it
 * out on what the person actually earned.
 */
export function toSalaryLine<T extends LineLike>(line: T, earning: boolean): T | null {
  const rule = salaryRuleOf(line);
  const { salary: _drop, ...rest } = line;
  const base = rest as T;
  switch (rule.mode) {
    case "off":
      return null;
    case "fixed":
      return asFixedLine(base, rule.amount ?? 0);
    case "formula": {
      const withFormula = asFormulaLine(base, rule.formula ?? "");
      return earning && rule.value != null ? { ...withFormula, amount: rule.value } : withFormula;
    }
    default: {
      // "Same as billing" pays a worked-out amount only while billing is still what it
      // was then (another line's salary rule changed its base). If billing has moved
      // since (bulk revision, master apply), the line follows billing again.
      const billedNow = Number(base.amount) || 0;
      const fresh = rule.billed != null && Math.abs(rule.billed - billedNow) < 0.005;
      return earning && rule.value != null && fresh && Math.abs(rule.value - billedNow) > 0.004
        ? { ...base, amount: rule.value }
        : base;
    }
  }
}

export function toSalaryLines<T extends LineLike>(lines: unknown, earning: boolean): T[] {
  if (!Array.isArray(lines)) return [];
  const out: T[] = [];
  for (const line of lines as T[]) {
    if (!line || typeof line !== "object") continue;
    const s = toSalaryLine(line, earning);
    if (s) out.push(s);
  }
  return out;
}

const LINE_COLUMNS: [string, boolean][] = [
  ["components", true],
  ["benefits", true],
  ["deductions", false],
  ["employer_contributions", false],
];

/**
 * Payroll copy of a saved contract_resources / contract_rate_revisions row.
 * Rows without any salary rule are returned unchanged (same object), so every
 * existing contract pays exactly as before.
 */
export function toSalaryRow<R extends Record<string, unknown>>(row: R): R {
  const has = LINE_COLUMNS.some(
    ([col]) =>
      Array.isArray(row[col]) &&
      (row[col] as { salary?: unknown }[]).some(
        (l) => l && typeof l === "object" && l.salary != null,
      ),
  );
  if (!has) return row;
  const next: Record<string, unknown> = { ...row };
  for (const [col, earning] of LINE_COLUMNS) {
    if (Array.isArray(row[col])) next[col] = toSalaryLines(row[col], earning);
  }
  return next as R;
}

/** Short words for a rule, for tables and exports. */
export function salaryRuleLabel(rule: SalaryRule): string {
  switch (rule.mode) {
    case "off":
      return "Not in salary";
    case "fixed":
      return `Own amount ₹${(rule.amount ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
    case "formula":
      return `Own formula: ${rule.formula}`;
    default:
      return "Same as billing";
  }
}
