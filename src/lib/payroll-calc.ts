// Shared payroll computation helpers used by the Payroll section.
//
// Wage formulas mirror the attendance page derivations: a candidate's earned
// gross for a period is `per-day × T Days`, where per-day is derived from the
// contract resource's monthly gross divided by the configured payroll-day
// base. Percentage deductions/contributions are recalculated from earned
// component bases, while explicitly fixed statutory rows stay fixed.
//
// In addition, each contract line (component / benefit / deduction /
// employer contribution) may carry a `formulaMode` + `formulaExpression`
// snapshotted from Allowance Manager or Cost Component Manager. When
// present, that formula is evaluated against a per-employee context and
// REPLACES the legacy proration for that line. Statutory ESI/EPF/PT still
// run as a final post-pass unless the line opts out of statutory via its
// own formula.
import { isPreviousPeriodLine } from "@/lib/statutory-heads";
import { formatMoney } from "./format";
import { normalizeBaseComponents } from "@/lib/base-components";
import { roundDutyDays } from "./duty-days";
import { isBillingAddOn } from "./contract-billing-addons";
import { evaluateExpression, evaluateFormula, expressionVariables, looseVarKey, parseFormulaConfig, presetToExpression, slugifyVar, type FormulaContext } from "./formula-engine";

export type AttendanceEntryLike = {
  candidate_id: string;
  entry_date: string;
  code: string;
  ot_hours: number | string | null;
};

export type AttendanceCodeLike = {
  code: string;
  counts_as_present: boolean;
  is_paid: boolean;
  // Fractional day contributed to the payable-day bucket. HD (Half-Day) = 0.5,
  // full-day codes = 1.0 (default), non-paid absence codes should be 0.
  // Backfilled by migration; older code rows that predate the column read as 1.0.
  day_value?: number | null;
};

export type AttendanceTotals = {
  pDays: number;
  otHours: number;
  otDays: number;
  phDays: number;
  otherPaidDays: number;
  tDays: number;
};

export const UNIT_DUTY_HOURS = 8;

/**
 * Strip trailing percentage / numeric qualifiers from a component name so
 * variants like "HRA 5%", "HRA 15 %", "HRA (10%)" all collapse to "HRA".
 * Idempotent and safe on names without a suffix.
 */
export function canonicalComponentName(name: string): string {
  const raw = String(name ?? "").trim();
  if (!raw) return raw;
  // Remove trailing "[(]?<num>[%]?[)]?" segments and trailing tag words like
  // "CTC", "Employer", "Employee", "EE", "ER" so variants such as
  // "Reliever Charges CTC" and "Reliever Charges" collapse to one column.
  let out = raw;
  for (let i = 0; i < 4; i++) {
    const next = out
      .replace(/[\s\-_]*[\(\[]?\s*\d+(?:\.\d+)?\s*%\s*[\)\]]?\s*$/gi, "")
      .replace(/[\s\-_]+\d+(?:\.\d+)?\s*$/g, "")
      .replace(/[\s\-_]*[\(\[]?\s*(ctc)\s*[\)\]]?\s*$/gi, "")
      .trim();
    if (next === out) break;
    out = next;
  }
  return out || raw;
}

/**
 * Sum amounts of items whose names canonicalize to the same value.
 * Preserves first-seen order; display name = canonical form.
 */
export function mergeByCanonicalName<T extends { name: string; amount: number | string | null | undefined }>(
  items: T[] | null | undefined,
): { name: string; amount: number }[] {
  if (!items || items.length === 0) return [];
  const map = new Map<string, { name: string; amount: number }>();
  for (const it of items) {
    const key = canonicalComponentName(it.name);
    if (!key) continue;
    const prev = map.get(key);
    if (prev) prev.amount = Math.round((prev.amount + (Number(it.amount) || 0)) * 100) / 100;
    else map.set(key, { name: key, amount: Math.round((Number(it.amount) || 0) * 100) / 100 });
  }
  return Array.from(map.values());
}

export function computeAttendanceTotals(
  candidateId: string,
  periodDates: string[],
  entries: AttendanceEntryLike[],
  codes: AttendanceCodeLike[],
  /** Unit-level public holiday credit: present on one of these dates earns `multiplier` extra duties. */
  ph?: { dates: Iterable<string>; multiplier: number } | null,
  /** Employee joining date (YYYY-MM-DD). Holidays before this date earn no PH credit. */
  joiningDate?: string | null,
  /**
   * Per-unit override for the duty value of one PH-marked day (units.ph_day_value).
   * Null/undefined falls back to the PH code's day_value in Attendance Code settings.
   * Nothing about the holiday value is hard-coded anywhere in this file.
   */
  phDayValueOverride?: number | null,
  /** Weekly Off (WO) marks count as Present days: for the whole line, or decided per day (a role's switch is dated with its rate). */
  woAsPresent?: boolean | ((date: string) => boolean),
): AttendanceTotals {
  const phDatesSet = new Set(ph?.dates ?? []);
  const phUnitMultiplier = Number(ph?.multiplier ?? 0) || 0;
  const phOverride =
    phDayValueOverride == null || Number.isNaN(Number(phDayValueOverride)) ? null : Number(phDayValueOverride);

  let unitPhDays = 0;
  const codeMap = new Map(codes.map((c) => [c.code, c]));
  // One attendance code per date (the last coded row, as before). An Extra
  // Duty-only row (no code, e.g. a 0.5 ED reliever line beside P) is a second
  // duty that day: its ED is added to the day instead of replacing the code.
  const entryMap = new Map<string, AttendanceEntryLike>();
  const extraEdByDate = new Map<string, number>();
  const hasCode = (e: AttendanceEntryLike) => String(e.code ?? "").trim() !== "";
  for (const e of entries) {
    if (e.candidate_id !== candidateId) continue;
    const prev = entryMap.get(e.entry_date);
    if (!prev) { entryMap.set(e.entry_date, e); continue; }
    if (hasCode(prev) && !hasCode(e)) {
      extraEdByDate.set(e.entry_date, (extraEdByDate.get(e.entry_date) ?? 0) + (Number(e.ot_hours) || 0));
    } else if (!hasCode(prev) && hasCode(e)) {
      extraEdByDate.set(e.entry_date, (extraEdByDate.get(e.entry_date) ?? 0) + (Number(prev.ot_hours) || 0));
      entryMap.set(e.entry_date, e);
    } else if (!hasCode(prev) && !hasCode(e)) {
      extraEdByDate.set(e.entry_date, (extraEdByDate.get(e.entry_date) ?? 0) + (Number(prev.ot_hours) || 0));
      entryMap.set(e.entry_date, e);
    } else {
      entryMap.set(e.entry_date, e);
    }
  }

  let pDays = 0;
  // NOTE: attendance_entries.ot_hours stores OT DAYS (0.5 = half OT day, 1 = one OT day).
  // The legacy "Hours" label is kept on the column for schema stability; the value is days.
  let otDaysSum = 0;
  let phCount = 0;
  let otherPaidDays = 0;

  for (const date of periodDates) {
    const e = entryMap.get(date);
    if (!e) continue;
    otDaysSum += (Number(e.ot_hours) || 0) + (extraEdByDate.get(date) ?? 0);
    const c = codeMap.get(e.code);
    if (!c) continue;
    // National/public holiday credit is granted for the day itself, whether the
    // employee worked (P + PH) or not (A + PH). Only the multiplier matters.
    // A holiday that falls before the employee joined earns no credit.
    const joinedByThisDate = !joiningDate || date >= joiningDate;
    // A day already marked PH is the holiday itself: it counts once through the PH code below and
    // must never also earn this automatic credit (same rule as the attendance sheet total).
    if (e.code !== "PH" && joinedByThisDate && phDatesSet.size > 0 && phUnitMultiplier > 0 && phDatesSet.has(date)) {
      unitPhDays += phUnitMultiplier;
    }
    if (e.code === "PH") {
      // Value of one Paid Holiday duty: the unit's own setting when present,
      // else the PH code's day_value from Attendance Code settings.
      const codeValue = c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value);
      phCount += phOverride != null ? phOverride : codeValue;
      continue;
    }

    // Fractional day contribution: HD = 0.5, full-day codes = 1, WO/A/etc = 0.
    // Default to 1 for legacy rows that don't have day_value populated.
    const dv = c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value);
    // "W" is the same Weekly Off as "WO" (the attendance sheet has always treated them alike).
    if (c.counts_as_present || ((e.code === "WO" || e.code === "W") && (typeof woAsPresent === "function" ? woAsPresent(date) : woAsPresent))) pDays += dv;
    else if (c.is_paid) otherPaidDays += dv;
  }

  const phDays = round2(phCount + unitPhDays);

  const otDays = roundDutyDays(otDaysSum);
  const otHours = otDays;
  // Total PAID days = present + paid holiday (double) + extra duty ONLY.
  // Other "paid" attendance codes (leave etc.) are tracked but do NOT add
  // payable days and must never inflate earnings or contributions.
  const tDays = roundDutyDays(round2(pDays) + phDays + otDays);
  return { pDays: round2(pDays), otHours, otDays, phDays, otherPaidDays: round2(otherPaidDays), tDays };
}

export type FixedCalcMethod = "flat" | "per_duty";
export type FixedDutyBucket = "p_days" | "ot_days" | "ph_days" | "other_paid_days";
/**
 * Duties a "per duty" line counts. Nothing ticked = every duty the salary pays
 * (present, paid holiday) — never zero (owner 18-Dec: 47 saved lines such as ER PF /
 * ESIC / management fee had no ticks and paid nothing). A weekly off counts only when
 * the site's weekly offs are switched on, and is then already in p_days (owner 28-Dec).
 * Extra Duty counts only when ticked, like every other deduction base.
 */
export const DEFAULT_PER_DUTY_BUCKETS: FixedDutyBucket[] = ["p_days", "ph_days"];
export function perDutyBuckets(list: unknown): FixedDutyBucket[] {
  const picked = Array.isArray(list) ? (list.filter((b) => b === "p_days" || b === "ot_days" || b === "ph_days" || b === "other_paid_days") as FixedDutyBucket[]) : [];
  return picked.length ? picked : DEFAULT_PER_DUTY_BUCKETS;
}
// Built-ins: "base_days" | "days_in_month" | "payable_days" | "fixed_26".
// Dynamic: "pdb:<uuid>" — references a Payroll Days Manager entry,
// resolved at runtime via options.dayBases passed to computeWages.
export type FixedDutyDivisor = string;

export type PayrollDayBaseDef = {
  id: string;
  code?: string | null;
  method: "actual_days" | "fixed_days" | "actual_minus_weekly_off" | "custom_weekdays" | "fixed_annual_average" | "actual_minus_days";
  fixedDays?: number | null;
  weeklyOffDay?: number | null;
  includedWeekdays?: number[] | null;
};

export type WageComponent = {
  allowanceId?: string | null;
  name: string;
  amount: number;
  calcType?: "percentage" | "fixed" | string;
  percentage?: number | string | null;
  baseComponents?: { label: string; operator: "+" | "-" }[];
  capAmount?: number | string | null;
  capFlatAmount?: number | string | null;
  includeInOt?: boolean | null;
  fixedCalcMethod?: FixedCalcMethod | null;
  fixedDutyComponents?: FixedDutyBucket[] | null;
  fixedDutyDivisor?: FixedDutyDivisor | null;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  /** Round this line to the nearest rupee. */
  roundOff?: boolean | null;
  /** Contract rounding for this line: "up" = next rupee, "nearest" = nearest. */
  roundMode?: string | null;
  /** Amount before the line's rounding, so later additions can re-round exactly. */
  preRoundAmount?: number | null;
};
export type BenefitLike = {
  name: string;
  amount: number | string | null;
  calcType?: "percentage" | "fixed" | string;
  percentage?: number | string | null;
  baseComponents?: { label: string; operator: "+" | "-" }[];
  capAmount?: number | string | null;
  capFlatAmount?: number | string | null;
  deductionCalcType?: "earned_salary" | "fixed_amount" | null;
  fixedCalcMethod?: FixedCalcMethod | null;
  fixedDutyComponents?: FixedDutyBucket[] | null;
  fixedDutyDivisor?: FixedDutyDivisor | null;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  /** Round this line to the nearest rupee. */
  roundOff?: boolean | null;
};


/** Optional ESI on Extra Duty (client exception). Formulas come from Cost Component Manager. */
export type OtEsiSetting = {
  enabled: boolean;
  eeId?: string | null;
  eeName?: string | null;
  eeFormula?: string | null;
  erId?: string | null;
  erName?: string | null;
  erFormula?: string | null;
};

export function normalizeOtEsi(raw: unknown): OtEsiSetting | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as OtEsiSetting;
  return r.enabled === true ? { ...r, enabled: true } : null;
}

/** Lines produced by ESI-on-Extra-Duty; statutory ESI placement leaves them alone. */
const isEdEsiLine = (i: unknown) => (i as { edEsi?: boolean } | null)?.edEsi === true;

/** Hourly Extra Duty wage × shift hours = ED pay per duty (8 h shift by default). */
export function edPerDutyFromHourly(rate: number | null | undefined, shiftHours: number | null | undefined): number {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return 0;
  const h = Number(shiftHours) > 0 ? Number(shiftHours) : 8;
  return Math.round(r * h * 100) / 100;
}

export type ContractResourceLike = {
  /** Role switch "Weekly off is paid" of the side this rate was read for (salary in payroll, billing on the invoice). */
  weeklyOffPaid?: boolean;
  designationId: string;
  /** Contract card "Round off final billing rate": bill the whole-rupee monthly value. */
  roundOffFinal?: boolean;
  /** Intermediate contract summary rounding carried into invoice billing. */
  roundOffTotals?: Record<string, boolean>;
  components: WageComponent[];
  benefits: BenefitLike[];
  deductions: BenefitLike[];
  employerContributions: BenefitLike[];
  /** Extra Duty multiplier (Pages "2X"); default 1. */
  otMultiplier?: number | null;
  /** ED base: selected components (default), full-month gross, or this month's earned gross. */
  otBasis?: "components" | "gross" | "earned_gross" | "formula" | "hourly" | null;
  /** Custom ED per-duty formula, e.g. "earned_gross / payroll_days * 2". */
  otFormula?: string | null;
  /** otBasis "hourly": Extra Duty wage per hour (₹). */
  otHourlyRate?: number | null;
  /** otBasis "hourly": ESIC per ED hour billed on top of the wage (₹, invoice only). */
  otHourlyEsic?: number | null;
  /** Salary's own OT: a day's pay is divided by this many hours (null = the post's duty hours). */
  otRateHours?: number | null;
  /** Invoice only: per-duty Extra Duty billing rate formula (see invoiceEdFormulaRate). Payroll ignores it. */
  invoiceEdRateFormula?: string | null;
  /** The formula came dated with the rate: it prices the invoice before the per-hour rate. */
  invoiceEdFormulaFirst?: boolean;
  /** Invoice only: agreed per-duty billing rate formula (see invoiceDayFormulaRate). Payroll ignores it. */
  invoiceDayRateFormula?: string | null;
  /** Invoice only: price this role's Extra Duty per hour on the invoice. */
  invoiceEdPerHour?: boolean;
  /** Invoice only: printed text for this role's Extra Duty line ({monthly} = monthly rate). */
  invoiceEdLabel?: string | null;
  /** Shift length of the contract line, used to turn an hourly ED rate into a per-duty rate. */
  otShiftHours?: number | null;
  /** ESI charged on the Extra Duty amount, only when switched on for the role. */
  otEsi?: OtEsiSetting | null;
  /** Salary-structure lines paid quarterly / half-yearly / yearly — never in monthly gross. */
  salaryDeferred?: { name: string; amount: number; payout: "monthly" | "quarterly" | "half_yearly" | "yearly"; held?: boolean; formulaMode?: string | null; formulaExpression?: string | null }[];
  /** The rate has no salary structure: payroll has no lines to pay and blocks this role. */
  salaryMissing?: boolean;
  payrollDayBase: {
    method: "actual_days" | "fixed_days" | "actual_minus_weekly_off" | "custom_weekdays" | "fixed_annual_average" | "actual_minus_days";
    fixedDays: number | null;
    weeklyOffDay: number | null;
    includedWeekdays?: number[] | null;
  } | null;
};

export type WageComputation = {
  contractGross: number;
  perDayRate: number;
  baseDays: number;
  earnedGross: number;
  ratio: number;
  components: WageComponent[];
  benefits: WageComponent[];
  deductions: WageComponent[];
  employerContributions: WageComponent[];
  /**
   * Reliever charges and management fee / service charges — Radiant's billed margin. Kept out of
   * employerContributions, its total, employer cost and the contribution ledger; shown on their own.
   */
  billingAddOns?: WageComponent[];
  /** Earned share of periodic salary lines that carry their own formula, worked out on this month's earned pay. */
  deferredFormulaEarned?: Record<string, number>;
  totalBillingAddOns?: number;
  totalDeductions: number;
  totalEmployerContributions: number;
  netPay: number;
  employerCost: number;
  otBaseAmount: number;
  perDutyOtAmount: number;
  otDuties: number;
  totalOtAmount: number;
  /**
   * Amount by which deductions exceed gross (0 when net pay is positive).
   * Net pay is still shown as max(0, …); this lets the UI warn instead of
   * silently hiding the gap. Nothing is carried forward automatically.
   */
  shortfall?: number;
};

/** Deductions in excess of gross, rounded to paise; 0 when gross covers them. */
export function wageShortfall(wages: Pick<WageComputation, "earnedGross" | "totalDeductions"> | null | undefined): number {
  if (!wages) return 0;
  const gap = round2((Number(wages.totalDeductions) || 0) - (Number(wages.earnedGross) || 0));
  return gap > 0 ? gap : 0;
}

// Earned-component name matching the Extra Duty (ED) wage line.
export const EXTRA_DUTY_COMPONENT_RE = /extra\s*duty|\bovertime\b|\bover\s*time\b/i;

const ESI_NAME_RE = /\besi(c)?\b/i;
const ESI_EARNED_GROSS_CEILING = 21000;
const EPF_NAME_RE = /\bepf\b|provident\s*fund|\bpf\b/i;
const BONUS_NAME_RE = /\bbonus\b/i;
const GRATUITY_NAME_RE = /\bgratuity\b/i;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Applies a contract line's rounding. Only the owner's "Round off" tick rounds
 * (nearest rupee); an imported `roundMode` ("up"/"nearest") is ignored so every
 * amount stays exact to the paisa unless rounding was deliberately chosen
 * (owner 20-Dec, test `no-auto-rounding`).
 */
function roundLineAmount(raw: number, _mode: string | null | undefined, roundOff: boolean | null | undefined): number {
  if (roundOff) return Math.round(raw);
  return raw;
}

/** Adds `extra` to a line on top of its unrounded value, then re-applies the line's rounding. */
function addToRoundedLine(item: WageComponent, extra: number): WageComponent {
  const raw = Number(item.preRoundAmount ?? item.amount) || 0;
  const next = raw + extra;
  return { ...item, amount: roundLineAmount(next, item.roundMode, item.roundOff), preRoundAmount: next };
}

// Washing allowance shows up as "Washing Allowance" or just "WA".
const WASHING_NAME_RE = /\bwashing\b|^\s*w\.?\s*a\.?\s*$/i;

function hasConfiguredFormula(item: { formulaExpression?: string | null }): boolean {
  return !!item.formulaExpression?.trim();
}

function normFormulaName(name: string): string {
  return String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Exact (full-name) formula keys claimed by a list of pay lines. */
function exactFormulaKeys(names: string[]): Set<string> {
  const out = new Set<string>();
  for (const n of names) {
    const raw = String(n ?? "").trim();
    if (!raw) continue;
    for (const label of [raw, canonicalComponentName(raw)]) {
      out.add(slugifyVar(label));
      out.add(normFormulaName(label));
    }
  }
  return out;
}

/**
 * `taken`: exact keys of the sibling pay lines. A short-name alias (e.g. `bonus`
 * from "Bonus (Addition)") is skipped when another line is literally named that,
 * so "Bonus" and "Bonus (Addition)" are not both summed into `bonus`.
 */
function formulaNameAliases(name: string, taken?: Set<string>): string[] {
  const raw = String(name ?? "").trim();
  if (!raw) return [];
  const canonical = canonicalComponentName(raw);
  const keys = new Set(
    [raw, canonical]
      .flatMap((label) => [normFormulaName(label), slugifyVar(label)])
      .filter(Boolean),
  );
  const compact = normFormulaName(canonical || raw);
  const pairs: Record<string, string[]> = {
    splallow: ["spl_allow", "specialallowance", "special_allowance"],
    splallowance: ["spl_allowance", "specialallowance", "special_allowance"],
    specialallowance: ["special_allowance", "splallow", "spl_allow", "splallowance", "spl_allowance"],
    convallow: ["conv_allow", "conveyanceallowance", "conveyance_allowance"],
    conveyanceallowance: ["conveyance_allowance", "convallow", "conv_allow"],
    wa: ["washingallowance", "washing_allowance"],
    washingallowance: ["washing_allowance", "wa"],
    hra: ["houserentallowance", "house_rent_allowance"],
    houserentallowance: ["house_rent_allowance", "hra"],
  };
  for (const alias of pairs[compact] ?? []) keys.add(alias);
  // Short name: the label before any percent/number/bracket, so a line named
  // "HRA 5% (Basic+DA)" is also reachable as `hra` in deduction formulas.
  const lead = raw.split(/[\d(%]/)[0].trim();
  if (lead && lead !== raw) {
    const leadSlug = slugifyVar(lead);
    const claimed = !!taken && (taken.has(leadSlug) || taken.has(normFormulaName(lead)));
    if (!claimed) {
      if (leadSlug && leadSlug !== "x") keys.add(leadSlug);
      for (const alias of pairs[normFormulaName(lead)] ?? []) keys.add(alias);
    }
  }
  return Array.from(keys);
}

function addFormulaContextAliases(ctx: FormulaContext, amount: number, name: string, taken?: Set<string>) {
  for (const key of formulaNameAliases(name, taken)) {
    const slug = slugifyVar(key);
    if (!slug) continue;
    ctx[slug] = round2((ctx[slug] ?? 0) + amount);
  }
}

/** Variables payroll always provides to deduction / contribution formulas. */
const BUILTIN_FORMULA_VARS = new Set([
  "basic", "da", "gross", "fixed_amount", "fixed_days", "working_days", "payable_days", "days_in_month",
  "present", "worked", "ot", "ph", "wo", "el", "pl", "earned_gross", "earnedgross", "earned_wages",
  "earnedwages", "fixed_gross", "ed_amount", "ph_amount", "ctc", "total_ctc",
  "extra_duty", "paid_holiday",
]);
const FORMULA_FUNCS = new Set(["min", "max", "round", "floor", "ceil", "if"]);

/**
 * Billing add-on variables. They are resolved in the billing step (after Total
 * CTC) — e.g. "Management Fee 10% (CTC + Reliever)" = (total_ctc +
 * reliever_charges) * 0.10 — and are 0 when the add-on is "Not applicable".
 * They are never pay lines, so payroll must not treat them as unknown.
 */
export const BILLING_ADDON_FORMULA_VARS = new Set([
  "reliever_charges", "reliever", "relieving_charges", "billing_rate", "management_fee", "final_billing_rate",
]);

/**
 * An unknown variable that names an optional allowance (e.g. technical_allowance
 * in the shared "EPF (Gross-HRA-Tech)" template) on a role that simply has no
 * such pay line. The engine evaluates it as 0, which is the intended result, so
 * it is reported as a warning, not a blocking error. Anything else (typos such
 * as d_a) stays blocking.
 */
export function isOptionalAllowanceVar(name: string): boolean {
  return /(^|_)allowance$/.test(name) || /(^|_)allow$/.test(name);
}

/**
 * Standard pay items a statutory formula may list (e.g. PF on
 * "basic + da + leave_pay + bonus") that not every role carries. Payroll
 * evaluates a missing one as 0, which is correct only when the role truly has
 * no such line — so a role with a similarly named line (e.g. "Leave Wages"
 * for leave_pay) still blocks as a name mismatch instead of silently
 * dropping that amount from the base.
 */
const STANDARD_PAY_ITEM_VARS: Record<string, string[]> = {
  leave_pay: ["leave"], leave_encashment: ["leave"], bonus: ["bonus"], bonus_addition: ["bonus"],
  exgratia: ["gratia", "exgratia"], bonus_exgratia: ["bonus", "gratia"], hra: ["hra", "house"],
  others: ["other"], wa: ["wash"], washing_allowance_addition: ["wash"], cca: ["cca", "city"],
  lww: ["lww", "welfare"], extra_duty_charges: ["extra"],
};

export function isMissingStandardPayItemVar(name: string, componentNames: string[]): boolean {
  const roots = STANDARD_PAY_ITEM_VARS[name];
  if (!roots) return false;
  const lines = componentNames.map((n) => String(n ?? "").toLowerCase().replace(/[^a-z]/g, ""));
  return !lines.some((line) => roots.some((r) => line.includes(r)));
}

/**
 * Variables in `expression` that payroll cannot resolve from the role's pay
 * lines. The formula engine treats an unknown name as 0, so a formula written
 * as `basic + d_a` on a role whose line is "DA" silently drops DA — this lists
 * those names so the editor / audits can flag them instead of under-charging.
 */
export function unknownFormulaVariables(expression: string | null | undefined, componentNames: string[]): string[] {
  const expr = String(expression ?? "").toLowerCase();
  // Preset formulas are stored as JSON and resolve components by name.
  if (!expr.trim() || expr.trim().startsWith("{")) return [];
  const known = new Set<string>([...BUILTIN_FORMULA_VARS, ...BILLING_ADDON_FORMULA_VARS]);
  const taken = exactFormulaKeys(componentNames);
  for (const n of componentNames) for (const k of formulaNameAliases(n, taken)) known.add(slugifyVar(k));
  const knownLoose = new Set(Array.from(known).map((k) => looseVarKey(k)));
  const vars = Array.from(new Set(expr.match(/\d*[a-z_][a-z0-9_]*/g) ?? []));
  return vars.filter((v) => !FORMULA_FUNCS.has(v) && !known.has(v) && !knownLoose.has(looseVarKey(v)));
}

/**
 * The ESIC wage-limit decision, shared by payroll and the contract salary screen
 * (owner 20-Dec: the screen showed ESIC on a 27,285 gross that payroll never deducts).
 * `esiLimitOn` (pay items whose total decides eligibility, matched by name aliases)
 * with `esiLimitBasis` "payrate" (contract monthly rate) or "earnings" (earned);
 * otherwise earned gross without Extra Duty. The limit is the line's saved
 * `capAmount`, else ₹21,000. Saved-contract payroll applies it only when a line
 * carries a saved limit.
 */
export function esiCeilingDecision(args: {
  deductions: { name: string; capAmount?: unknown }[];
  employerContributions: { name: string; capAmount?: unknown }[];
  rateComponents: { name: string; amount: number | string | null | undefined }[];
  earnedComponents: { name: string; amount: number | string | null | undefined }[];
  earnedGrossExcludingEd: number;
  savedContractOnly: boolean;
}): { above: boolean; hasSavedCeiling: boolean; ceiling: number; /** The amount compared with the limit, and the pay items it was made of (empty = full gross). */ tested: number; testedOn: string[] } {
  const findEsi = <T extends { name: string }>(items: T[]) => items.find((i) => ESI_NAME_RE.test(i.name));
  const employeeEsiItem = findEsi(args.deductions) as (BenefitLike & { esiLimitOn?: string[]; esiLimitBasis?: string }) | undefined;
  const employerEsiItem = findEsi(args.employerContributions) as (BenefitLike & { esiLimitOn?: string[]; esiLimitBasis?: string }) | undefined;
  const ceiling = Number(employeeEsiItem?.capAmount) || Number(employerEsiItem?.capAmount) || ESI_EARNED_GROSS_CEILING;
  const esiLimitSrc = employeeEsiItem ?? employerEsiItem;
  const esiLimitKeys = Array.isArray(esiLimitSrc?.esiLimitOn) ? esiLimitSrc.esiLimitOn.map((k) => slugifyVar(k)) : [];
  const sumByKeys = (list: { name: string; amount: number | string | null | undefined }[]) => {
    const taken = exactFormulaKeys(list.map((c) => c.name));
    return list
      .filter((c) => formulaNameAliases(c.name, taken).some((a) => esiLimitKeys.includes(slugifyVar(a))))
      .reduce((s2, c) => s2 + (Number(c.amount) || 0), 0);
  };
  const hasSavedCeiling = Number(employeeEsiItem?.capAmount) > 0 || Number(employerEsiItem?.capAmount) > 0;
  const tested = esiLimitKeys.length > 0
    ? (esiLimitSrc?.esiLimitBasis === "earnings" ? sumByKeys(args.earnedComponents) : sumByKeys(args.rateComponents))
    : args.earnedGrossExcludingEd;
  const above = args.savedContractOnly && !hasSavedCeiling ? false : tested > ceiling;
  return { above, hasSavedCeiling, ceiling, tested, testedOn: esiLimitKeys };
}

/** Above the ESIC limit every ESI line is 0, except a line marked `noEsiCeiling`. */
export function zeroEsiAboveCeiling<T extends { name: string; amount: number | string | null | undefined }>(items: T[]): T[] {
  return items.map((i) => (ESI_NAME_RE.test(i.name) && !(i as T & { noEsiCeiling?: boolean }).noEsiCeiling ? { ...i, amount: 0 } : i));
}

/**
 * An ESIC line whose own formula stops at a wage limit (`if(gross > 21000, 0, gross * 0.0075)`): charged on `part`
 * of the month's pay, does it stop on the whole month's pay? Both are read by the formula itself, so no limit is
 * assumed; a formula that cannot be read from pay items alone (duty counts etc.) answers false.
 */
export function esiFormulaStopsForMonth(line: { name: string; formulaMode?: string | null; formulaExpression?: string | null }, part: { name: string; amount: number }[], month: { name: string; amount: number }[]): boolean {
  if (!ESI_NAME_RE.test(line.name) || !/\bif\s*\(/i.test(line.formulaExpression ?? "")) return false;
  const cfg = parseFormulaConfig(line.formulaMode, line.formulaExpression);
  const chargedOn = (items: { name: string; amount: number }[]) => {
    const sum = (keep: (name: string) => boolean) => round2(items.filter((i) => keep(i.name)).reduce((n, i) => n + (Number(i.amount) || 0), 0));
    const ctx: FormulaContext = {};
    const taken = exactFormulaKeys(items.map((i) => i.name));
    items.forEach((i) => addFormulaContextAliases(ctx, Number(i.amount) || 0, i.name, taken));
    const isEd = (n: string) => EXTRA_DUTY_COMPONENT_RE.test(n), isPh = (n: string) => n === "Paid Holiday";
    Object.assign(ctx, { gross: sum((n) => !isEd(n) && !isPh(n)), earned_gross: sum(() => true), ed_amount: sum(isEd), ph_amount: sum(isPh) });
    const r = evaluateFormula(cfg, ctx);
    return r.error ? null : r.amount;
  };
  const here = chargedOn(part), whole = chargedOn(month);
  return here != null && whole != null && here > 0 && whole <= 0;
}

function applyEsiRule(
  items: WageComponent[],
  share: number,
  _defaultName: string,
  aboveCeiling = false,
): WageComponent[] {
  // Only the FIRST matching row carries the statutory amount; any other
  // ESI-named rows are zeroed so the contract can't double-count ESI.
  // If the contract has no ESI row, do NOT auto-inject — the contract is
  // the source of truth for whether ESI applies to this resource.
  // CUSTOM-FORMULA WINS: if the row carries its own formula_expression,
  // keep the already-evaluated amount instead of overwriting with statutory —
  // but the statutory wage ceiling still zeroes it.
  let placed = false;
  return items.map((i) => {
    // A correction of an earlier month ("… previous period") is an amount of its own, never this month's ESIC.
    if (!ESI_NAME_RE.test(i.name) || isEdEsiLine(i) || isPreviousPeriodLine(i.name)) return i;
    // Per-line opt-out: `noEsiCeiling` charges the formula regardless of gross.
    if (hasConfiguredFormula(i))
      return aboveCeiling && !(i as { noEsiCeiling?: boolean }).noEsiCeiling
        ? { ...i, amount: 0 }
        : i;
    // An amount typed on the contract itself is kept (already prorated).
    if ((i as { contractOverride?: boolean }).contractOverride === true && !placed) {
      placed = true;
      return aboveCeiling ? { ...i, amount: 0 } : i;
    }
    if (placed) return { ...i, amount: 0 };
    placed = true;
    return { ...i, amount: share };
  });
}

export function calculateEsiAmounts(
  earnedGross: number,
  earnedComponents: WageComponent[],
  options: { employeePct?: number; employerPct?: number; ceiling?: number } = {},
): { base: number; employee: number; employer: number } {
  const earnedComponentAmount = (pattern: RegExp) =>
    earnedComponents
      .filter((c) => pattern.test(c.name))
      .reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const earnedWashing = earnedComponentAmount(WASHING_NAME_RE);
  const earnedConveyance = earnedComponentAmount(/\bconveyance\b|\bconv\.?\b/i);
  const base = Math.max(0, earnedGross - earnedWashing - earnedConveyance);
  const ceiling = options.ceiling && options.ceiling > 0 ? options.ceiling : ESI_EARNED_GROSS_CEILING;
  if (base > ceiling) {
    return { base, employee: 0, employer: 0 };
  }
  // Statutory ESIC rule: only up to ₹21,000 earned gross; contributions are
  // exact to the paisa (no automatic rounding, owner 20-Dec).
  const employeePct = options.employeePct && options.employeePct > 0 ? options.employeePct : 0.75;
  const employerPct = options.employerPct && options.employerPct > 0 ? options.employerPct : 3.25;
  return {
    base,
    employee: base > 0 ? round2(base * (employeePct / 100)) : 0,
    employer: base > 0 ? round2(base * (employerPct / 100)) : 0,
  };
}

/**
 * `extraEsiWage`: ESI-eligible per-employee allowances (additions) already
 * included in `wages.earnedGross`. Contract ESI lines with their own formula
 * only see contract pay items, so this amount is added to their base here
 * (line percentage, then the line's own rounding on the unrounded total).
 */
export function applyEsiToWageComputation(
  wages: WageComputation,
  opts: { isDisabled?: boolean; extraEsiWage?: number } = {},
): WageComputation {
  const firstEsi = (items: WageComponent[]) => items.find((i) => ESI_NAME_RE.test(i.name) && !isEdEsiLine(i) && !isPreviousPeriodLine(i.name));
  const employeeEsi = firstEsi(wages.deductions);
  const employerEsi = firstEsi(wages.employerContributions);
  // Statutory disability workers get raised ceiling of ₹25,000.
  const configuredCeiling =
    Number(employeeEsi?.capAmount) || Number(employerEsi?.capAmount) || ESI_EARNED_GROSS_CEILING;
  const ceiling = opts.isDisabled
    ? Math.max(configuredCeiling, ESI_DISABILITY_CEILING)
    : configuredCeiling;
  const edAmount = wages.components
    .filter((c) => EXTRA_DUTY_COMPONENT_RE.test(c.name))
    .reduce((s2, c) => s2 + (Number(c.amount) || 0), 0);
  const esi = calculateEsiAmounts(
    Math.max(0, round2(wages.earnedGross - edAmount)),
    wages.components.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name)),
    {
    employeePct: Number(employeeEsi?.percentage) || 0.75,
      employerPct: Number(employerEsi?.percentage) || 3.25,
      ceiling,
    },
  );
  const extra = Math.max(0, Number(opts.extraEsiWage) || 0);
  const addExtraToFormulaLines = (items: WageComponent[], defaultPct: number): WageComponent[] => {
    if (!(extra > 0)) return items;
    let placed = false;
    return items.map((i) => {
      if (placed || !ESI_NAME_RE.test(i.name) || isEdEsiLine(i) || !hasConfiguredFormula(i)) return i;
      placed = true;
      // Zero = not covered this month (above the ESI limit); allowances don't change that.
      if (!((Number(i.amount) || 0) > 0)) return i;
      const pct = Number(i.percentage) > 0 ? Number(i.percentage) : defaultPct;
      return addToRoundedLine(i, (extra * pct) / 100);
    });
  };
  const deductions = applyEsiRule(
    addExtraToFormulaLines(wages.deductions, 0.75),
    esi.employee,
    "ESI Employee Contribution",
  );
  const employerContributions = applyEsiRule(
    addExtraToFormulaLines(wages.employerContributions, 3.25),
    esi.employer,
    "ESI Employer Contribution",
  );
  const totalDeductions = deductions.reduce((s, d) => s + d.amount, 0);
  const totalEmployerContributions = employerContributions.reduce((s, d) => s + d.amount, 0);
  return {
    ...wages,
    deductions,
    employerContributions,
    totalDeductions: round2(totalDeductions),
    totalEmployerContributions: round2(totalEmployerContributions),
    netPay: Math.max(0, round2(wages.earnedGross - totalDeductions)),
    employerCost: round2(wages.earnedGross + totalEmployerContributions),
  };
}

// ---- Professional Tax (PT) ----
// PT is resolved per employee from the Professional Tax Manager slabs using:
//   - Unit billing state (with optional pincode for region disambiguation)
//   - Candidate gender (fallback "all")
//   - Earned gross for the period (monthly)
// The matching slab's tax_per_month becomes that employee's PT for the period.

export type PtSlabLike = {
  id?: string;
  state: string;
  region_label: string;
  salary_min: number;
  salary_max: number | null;
  tax_per_month: number;
  gender: string;
};

export type PincodeRangeLike = {
  state: string;
  region_label: string;
  range_start: number;
  range_end: number;
  is_excluded: boolean;
};

const PT_NAME_RE = /\bprofessional\s*tax\b|\bp\.?\s*tax\b|\bpt\b/i;
const ptNorm = (s: string) =>
  s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

export type PtResolveInput = {
  state?: string | null;
  pincode?: string | null;
  gender?: string | null;
  earnedGross: number;
  slabs: PtSlabLike[];
  ranges?: PincodeRangeLike[];
};

export type PtResolveResult = {
  amount: number;
  state: string | null;
  regionLabel: string | null;
  slabId: string | null;
  source: "resolved" | "no_state" | "no_slab" | "no_match";
};

export function resolvePtAmount(input: PtResolveInput): PtResolveResult {
  const { state, pincode, gender, earnedGross, slabs, ranges } = input;
  const stateStr = (state ?? "").trim();
  if (!stateStr) {
    return { amount: 0, state: null, regionLabel: null, slabId: null, source: "no_state" };
  }

  // 1) Narrow to slabs of this state.
  const stateSlabs = slabs.filter((s) => ptNorm(s.state) === ptNorm(stateStr));
  if (stateSlabs.length === 0) {
    return { amount: 0, state: stateStr, regionLabel: null, slabId: null, source: "no_slab" };
  }

  // 2) Pick region using pincode → range lookup; else most common region in state.
  let regionLabel: string | null = null;
  const pinTrim = (pincode ?? "").trim();
  if (pinTrim.length === 6 && ranges && ranges.length > 0) {
    const pin = parseInt(pinTrim, 10);
    if (Number.isFinite(pin)) {
      const containing = ranges.filter(
        (r) => ptNorm(r.state) === ptNorm(stateStr) && pin >= r.range_start && pin <= r.range_end,
      );
      const candidates: Array<{ region_label: string; span: number }> = [];
      for (const r of containing) {
        if (r.is_excluded) continue;
        const excluded = containing.some(
          (x) =>
            x.is_excluded &&
            ptNorm(x.region_label) === ptNorm(r.region_label),
        );
        if (excluded) continue;
        candidates.push({ region_label: r.region_label, span: r.range_end - r.range_start });
      }
      candidates.sort((a, b) => a.span - b.span);
      if (candidates.length > 0) regionLabel = candidates[0].region_label;
    }
  }

  let regionSlabs = regionLabel
    ? stateSlabs.filter((s) => ptNorm(s.region_label) === ptNorm(regionLabel!))
    : stateSlabs;
  if (regionSlabs.length === 0) {
    // Fallback: "All Pincodes" if present, else any region in the state.
    const allPincodes = stateSlabs.filter((s) => /all\s*pincodes/i.test(s.region_label));
    regionSlabs = allPincodes.length > 0 ? allPincodes : stateSlabs;
    regionLabel = regionSlabs[0]?.region_label ?? regionLabel;
  }

  // 3) Filter by gender. Try exact match, then "all".
  const g = (gender ?? "").trim().toLowerCase();
  let genderSlabs = regionSlabs.filter((s) => s.gender.toLowerCase() === g);
  if (genderSlabs.length === 0) {
    genderSlabs = regionSlabs.filter((s) => s.gender.toLowerCase() === "all");
  }
  if (genderSlabs.length === 0) {
    // Gender not recorded on the employee (or no "all" slab for this state,
    // e.g. Maharashtra which only has male/female slabs). Fall back to the
    // standard (male) schedule so PT is never silently skipped; the female
    // exemption only applies when gender is explicitly recorded as female.
    genderSlabs = regionSlabs.filter((s) => s.gender.toLowerCase() === "male");
  }
  if (genderSlabs.length === 0) {
    return { amount: 0, state: stateStr, regionLabel, slabId: null, source: "no_match" };
  }

  // 4) Find slab whose salary range covers earnedGross.
  const hit = genderSlabs.find(
    (s) =>
      earnedGross >= Number(s.salary_min || 0) &&
      (s.salary_max == null || earnedGross <= Number(s.salary_max)),
  );
  if (!hit) {
    return { amount: 0, state: stateStr, regionLabel, slabId: null, source: "no_match" };
  }
  return {
    amount: Number(hit.tax_per_month) || 0,
    state: stateStr,
    regionLabel,
    slabId: hit.id ?? null,
    source: "resolved",
  };
}

function applyPtRule(items: WageComponent[], amount: number, _defaultName: string): WageComponent[] {
  // CONTRACT DECIDES: PT is charged only when the contract has a PT line.
  // No PT line on the contract = no PT in payroll (never auto-added).
  // CUSTOM-FORMULA WINS: PT rows with their own formula keep the evaluated
  // amount. Statutory slab lookup only fills plain (formula-less) PT rows.
  let placed = false;
  return items.map((i) => {
    if (!PT_NAME_RE.test(i.name) || isPreviousPeriodLine(i.name)) return i;
    if (hasConfiguredFormula(i)) return i;
    if (placed) return { ...i, amount: 0 };
    placed = true;
    return { ...i, amount };
  });
}

export function applyPtToWageComputation(
  wages: WageComputation,
  ptAmount: number,
): WageComputation {
  const deductions = applyPtRule(wages.deductions, ptAmount, "Professional Tax (PT)");
  const totalDeductions = deductions.reduce((s, d) => s + d.amount, 0);
  return {
    ...wages,
    deductions,
    totalDeductions: round2(totalDeductions),
    netPay: Math.max(0, round2(wages.earnedGross - totalDeductions)),
  };
}

// ---- Labour Welfare Fund (LWF) ----
// Live-synced from the LWF Master (Control Center) via `labour_welfare_funds`.
// Matches any deduction / employer-contribution row whose name mentions LWF or
// "Labour Welfare". If no matching row exists, does nothing (contracts opt in
// by including an LWF cost-component). Only fires in the configured
// deduction_months and only when the master row is enabled.
const LWF_NAME_RE = /\blwf\b|labour\s*welfare/i;

export type LwfApplyInput = {
  employee: number;
  employer: number;
  applies: boolean; // false => zero out both sides (out of window / disabled)
};

function applyLwfRule(items: WageComponent[], amount: number, applies: boolean): WageComponent[] {
  let placed = false;
  return items.map((i) => {
    if (!LWF_NAME_RE.test(i.name) || isPreviousPeriodLine(i.name)) return i;
    if (hasConfiguredFormula(i)) return i; // custom formula wins
    if (!applies) return { ...i, amount: 0 };
    if (placed) return { ...i, amount: 0 };
    placed = true;
    return { ...i, amount: round2(amount) };
  });
}

export function applyLwfToWageComputation(
  wages: WageComputation,
  lwf: LwfApplyInput,
): WageComputation {
  const deductions = applyLwfRule(wages.deductions, lwf.employee, lwf.applies);
  const employerContributions = applyLwfRule(
    wages.employerContributions,
    lwf.employer,
    lwf.applies,
  );
  const totalDeductions = deductions.reduce((s, d) => s + d.amount, 0);
  const totalEmployerContributions = employerContributions.reduce((s, d) => s + d.amount, 0);
  return {
    ...wages,
    deductions,
    employerContributions,
    totalDeductions: round2(totalDeductions),
    totalEmployerContributions: round2(totalEmployerContributions),
    netPay: Math.max(0, round2(wages.earnedGross - totalDeductions)),
    employerCost: round2(wages.earnedGross + totalEmployerContributions),
  };
}

// ---- Employer EPF row ----
// The employer PF contribution stays as ONE row, using the exact component
// name configured on the contract (e.g. "ER-EPF nocap"). We deliberately do
// NOT split it into an EPS + EPF Employer pair — the register must mirror the
// contract line-for-line. Kept as a no-op for call-site compatibility.
export function applyEpfBreakdownToWageComputation(
  wages: WageComputation,
  _options?: { epfCapEnabled?: boolean },
): WageComputation {
  return wages;
}


// ---- Statutory constants (industry defaults, exported for future engine work) ----
// These are the standard India statutory limits. They are exported here so
// downstream code can reference a single source of truth. The engine currently
// respects contract-configured percentages and caps for backward-compat; use
// these constants when hardening EPF / Bonus / Gratuity in a follow-up.
export const EPF_WAGE_CEILING = 15000;      // ₹15,000 monthly wage ceiling
export const EPS_CAP = 1250;                // 8.33% of 15,000 employer share cap
export const EDLI_RATE = 0.005;             // 0.5% of wages (capped by EPF ceiling)
export const EDLI_ADMIN_RATE = 0.005;       // 0.5% administrative charges
export const BONUS_CAP = 7000;              // Statutory bonus salary cap
export const BONUS_RATE_MIN = 0.0833;       // 8.33% minimum bonus
export const GRATUITY_RATE = 0.0481;        // 4.81% monthly accrual (15/26 of Basic per year)
export const ESI_DISABILITY_CEILING = 25000;// ₹25,000 ceiling for disabled workers

function scaleItems(items: BenefitLike[], ratio: number, perDuty?: (i: BenefitLike) => number): WageComponent[] {
  return items.map((i) => ({
    ...i,
    name: i.name,
    amount: i.fixedCalcMethod === "per_duty" && perDuty
      ? perDuty(i)
      : round2((Number(i.amount) || 0) * ratio),
  }));

}

function benefitAmountFromConfig(
  item: BenefitLike | undefined,
  earnedComponents: WageComponent[],
  contractComponents: WageComponent[],
  ratio: number,
): number {
  if (!item) return 0;
  if (item.calcType !== "percentage") {
    // An amount typed on the contract follows attendance like the line it replaced.
    return (item as { contractOverride?: boolean }).contractOverride === true
      ? round2((Number(item.amount) || 0) * ratio)
      : round2(Number(item.amount) || 0);
  }

  const amountMap = (items: WageComponent[]) => {
    const map = new Map<string, number>();
    const taken = exactFormulaKeys(items.map((c) => c.name));
    for (const c of items) {
      const amount = Number(c.amount) || 0;
      const keys = new Set(formulaNameAliases(c.name, taken));
      keys.forEach((key) => map.set(key, round2((map.get(key) ?? 0) + amount)));
    }
    return map;
  };
  const earnedByName = amountMap(earnedComponents);
  const contractByName = amountMap(contractComponents);
  const earnedGross = round2(earnedComponents.reduce((sum, c) => sum + (Number(c.amount) || 0), 0));
  const contractGross = round2(contractComponents.reduce((sum, c) => sum + (Number(c.amount) || 0), 0));
  // Plain names ("Basic"), { label, operator } objects and names split into
  // letters by an old copy bug all mean the same base (see base-components).
  const bases = normalizeBaseComponents(item.baseComponents);
  const base = bases.reduce((sum, b) => {
    const key = normFormulaName(String(b.label ?? ""));
    const contractValue =
      key === "gross" || key === "fgross" || key === "fixedgross" || key === "contractgross"
        ? contractGross
        : contractByName.get(key) ?? 0;
    const value =
      key === "gross" || key === "earnedgross" || key === "egross" || key === "salarygross"
        ? earnedGross
        : (earnedByName.get(key) ?? round2(contractValue * ratio));
    return b.operator === "-" ? sum - value : sum + value;
  }, 0);
  let amount = (Number(item.percentage) || 0) * Math.max(0, base) / 100;
  const capAmount = Number(item.capAmount) || 0;
  if (capAmount > 0 && base > capAmount) {
    amount = Number(item.capFlatAmount) > 0
      ? Number(item.capFlatAmount) || 0
      : (Number(item.percentage) || 0) * capAmount / 100;
  }
  return round2(amount);
}

export function computeWages(
  totals: AttendanceTotals,
  resource: ContractResourceLike,
  periodDayCount: number,
  options?: {
    /** Client payroll uses saved contract settings without inferred statutory rates. */
    savedContractOnly?: boolean;
    phOverrideAmount?: number;
    periodDates?: Date[];
    dayBases?: PayrollDayBaseDef[];
    /**
     * Unit-level EPF cap policy (units.epf_cap_enabled), inherited by the contract.
     * true  → EPF base is capped at the ₹15,000 wage ceiling.
     * false → no ceiling; EPF is computed on the full configured base.
     * undefined → legacy behaviour: whatever the contract line configures.
     */
    epfCapEnabled?: boolean;
    /** ESI lines with no rounding set on the contract round up to the next rupee. */
    esiRoundUp?: boolean;
  },
): WageComputation {
  if (options?.savedContractOnly && !resource.payrollDayBase) throw new Error("Missing saved payroll day base");
  const contractGross = resource.components.reduce(
    (s, c) => s + (Number(c.amount) || 0),
    0,
  );

  // Resolve base days from payroll-day-base method.
  // Default base = 26 (vendor convention for contract-labour wage registers)
  // rather than calendar days, so contracts without an explicit Payroll Day
  // Base still match the standard register format.
  const FALLBACK_BASE_DAYS = 26;
  let baseDays = FALLBACK_BASE_DAYS;
  const pdb = resource.payrollDayBase;
  if (pdb) {
    if (pdb.method === "fixed_days" && pdb.fixedDays && pdb.fixedDays > 0) {
      baseDays = pdb.fixedDays;
    } else if (pdb.method === "fixed_annual_average") {
      baseDays = Number(pdb.fixedDays) > 0 ? Number(pdb.fixedDays) : 30.4166;
    } else if (pdb.method === "actual_minus_days") {
      // e.g. "Days Minus Four": 31-day window → 27, 30 → 26.
      const subtract = Number(pdb.fixedDays) > 0 ? Number(pdb.fixedDays) : 0;
      baseDays = Math.max(periodDayCount - subtract, 1);
    } else if (pdb.method === "actual_minus_weekly_off") {
      // Count the real weekly-off days (default Sunday) in the period when
      // dates are known; otherwise approximate with 4.
      const off = pdb.weeklyOffDay ?? 0;
      const dates = options?.periodDates ?? [];
      baseDays = dates.length > 0
        ? Math.max(dates.reduce((n, d) => n + (d.getDay() === off ? 0 : 1), 0), 1)
        : Math.max(periodDayCount - 4, 1);
    } else if (pdb.method === "actual_days") {
      baseDays = periodDayCount;
    } else if (pdb.method === "custom_weekdays") {
      const allowed = Array.isArray(pdb.includedWeekdays) ? pdb.includedWeekdays : [];
      if (allowed.length === 0) {
        baseDays = FALLBACK_BASE_DAYS;
      } else if (options?.periodDates && options.periodDates.length > 0) {
        baseDays = options.periodDates.reduce(
          (n, d) => n + (allowed.includes(d.getDay()) ? 1 : 0),
          0,
        );
      } else {
        // No period dates available — approximate by ratio of allowed weekdays.
        baseDays = Math.max(Math.round((periodDayCount * allowed.length) / 7), 1);
      }
      if (baseDays <= 0) baseDays = FALLBACK_BASE_DAYS;
    } else {
      baseDays = FALLBACK_BASE_DAYS;
    }
  }
  if (baseDays <= 0) baseDays = FALLBACK_BASE_DAYS;

  // ---- New earning model (matches vendor wage register) ----
  // 1. Per-component base earnings prorate ONLY by present days:
  //        componentAmount × P / baseDays
  //    PH and OT no longer inflate every component.
  // 2. PH is paid as ONE separate line = (contractGross / baseDays) × PH_count.
  // 3. OT is paid as ONE separate line = (Basic+DA) / (baseDays × 8) × 2 × OT_hours.
  // 4. earnedGross = scaled components + PH line + OT line.
  // Verified against FPL May-2026 register (e.g. Sambhaji Mastake: 21 P ×
  // 26076/26 = 21,061.85 base + 1 PH × 1003.31 + 8 OT × (Basic+DA 12,888 /
  // 208) × 2 = 991.38  →  Gross 23,056).
  const perDayRate = contractGross / baseDays;
  // phDays is already expressed in duty-days (PH count × the PH day_value
  // configured in Attendance Code settings, plus unit holiday credit).
  const phCount = totals.phDays;

  // Earnings prorate on PRESENT days only. Non-present "paid" codes do not
  // add payable days; PH and ED are paid through their own separate lines.
  const basePaidDays = totals.pDays;
  const baseRatio = baseDays > 0 ? basePaidDays / baseDays : 0;

  // Per-duty / duty-bucket helpers (used by both component proration and
  // fixed-amount deductions/contributions further below).
  const dutyBucketValueEarly = (bucket: FixedDutyBucket): number => {
    switch (bucket) {
      case "p_days": return totals.pDays;
      case "ot_days": return totals.otDays;
      case "ph_days": return totals.phDays;
      case "other_paid_days": return totals.otherPaidDays;
      default: return 0;
    }
  };
  // Resolve a divisor key (built-in or "pdb:<uuid>" from Payroll Days
  // Manager) to its day count. Falls back to baseDays when unknown.
  const dayBasesById = new Map<string, PayrollDayBaseDef>();
  for (const b of options?.dayBases ?? []) dayBasesById.set(b.id, b);
  const resolveDayBaseCount = (base: PayrollDayBaseDef): number => {
    switch (base.method) {
      case "fixed_days":
        return Number(base.fixedDays) > 0 ? Number(base.fixedDays) : baseDays;
      case "fixed_annual_average":
        return Number(base.fixedDays) > 0 ? Number(base.fixedDays) : 30.4166;
      case "actual_days":
        return periodDayCount;
      case "actual_minus_days": {
        const subtract = Number(base.fixedDays) > 0 ? Number(base.fixedDays) : 0;
        return Math.max(periodDayCount - subtract, 1);
      }
      case "actual_minus_weekly_off": {
        const wd = base.weeklyOffDay;
        if (wd == null) return Math.max(periodDayCount - 4, 1);
        if (options?.periodDates && options.periodDates.length > 0) {
          return options.periodDates.reduce((n, d) => n + (d.getDay() === wd ? 0 : 1), 0);
        }
        return Math.max(periodDayCount - 4, 1);
      }
      case "custom_weekdays": {
        const allowed = Array.isArray(base.includedWeekdays) ? base.includedWeekdays : [];
        if (allowed.length === 0) return baseDays;
        if (options?.periodDates && options.periodDates.length > 0) {
          return options.periodDates.reduce((n, d) => n + (allowed.includes(d.getDay()) ? 1 : 0), 0);
        }
        return Math.max(Math.round((periodDayCount * allowed.length) / 7), 1);
      }
      default:
        return baseDays;
    }
  };
  const resolveDivisor = (key: FixedDutyDivisor | null | undefined): number => {
    if (typeof key === "string" && key.startsWith("pdb:")) {
      const base = dayBasesById.get(key.slice(4));
      if (base) {
        const n = resolveDayBaseCount(base);
        return n > 0 ? n : baseDays;
      }
      return baseDays;
    }
    switch (key) {
      case "days_in_month": return periodDayCount;
      case "payable_days":  return basePaidDays;
      case "fixed_26":      return 26;
      case "base_days":
      default:              return baseDays;
    }
  };
  const perDutyAmountEarly = (i: { amount?: number | string | null; fixedDutyComponents?: FixedDutyBucket[] | null; fixedDutyDivisor?: FixedDutyDivisor | null }): number => {
    const configured = Number(i.amount) || 0;
    const buckets = perDutyBuckets(i.fixedDutyComponents);
    const totalDuties = buckets.reduce((s, b) => s + dutyBucketValueEarly(b), 0);
    const divisor = resolveDivisor(i.fixedDutyDivisor);
    const perDuty = divisor > 0 ? configured / divisor : 0;
    return round2(perDuty * totalDuties);
  };

  // Pass 1: pro-rate every non-formula component so we know the earned
  // base value for each (Basic, Spl Allow, ...) BEFORE evaluating any
  // formula. This way a formula like `5% of (Basic + Spl Allow)` scales
  // with attendance instead of always returning the full-month amount.
  const componentEarnedAmounts: number[] = resource.components.map((c) => {
    if (c.fixedCalcMethod === "per_duty") return perDutyAmountEarly(c);
    return round2((Number(c.amount) || 0) * baseRatio);
  });
  const earnedContractGrossPreFormula = componentEarnedAmounts.reduce((s, v) => s + v, 0);

  // FormulaContext shared by every line that opts into the engine.
  // Variables match what Allowance Manager / Cost Component Manager expose.
  const baseFormulaCtx: FormulaContext = {
    basic: 0,
    da: 0,
    // `gross` exposed to formulas = earned gross (pro-rated).
    gross: round2(earnedContractGrossPreFormula),
    fixed_amount: 0,
    fixed_days: baseDays,
    working_days: periodDayCount,
    payable_days: basePaidDays,
    days_in_month: periodDayCount,
    present: totals.pDays,
    worked: totals.pDays, // alias of present (legacy)
    ot: totals.otDays,
    ph: totals.phDays,
    wo: 0,
    el: 0,
    pl: totals.otherPaidDays,
  };
  // Expose every contract component as a slugified variable, using the
  // PRO-RATED earned amount (not the full-month contract amount).
  const resourceTaken = exactFormulaKeys(resource.components.map((c) => c.name));
  resource.components.forEach((c, idx) => {
    addFormulaContextAliases(baseFormulaCtx, componentEarnedAmounts[idx] ?? 0, c.name, resourceTaken);
  });

  const tryFormulaAmount = (
    item: { formulaMode?: string | null; formulaExpression?: string | null; amount?: number | string | null },
  ): number | null => {
    if (!hasConfiguredFormula(item)) return null;
    const cfg = parseFormulaConfig(item.formulaMode, item.formulaExpression);
    if (!cfg) return null;
    if (cfg.mode === "advanced" && (!cfg.expression || !cfg.expression.trim())) return null;
    // Flat-amount formulas also prorate: scale configured fixed_amount by ratio.
    const fixedAmt = round2((Number(item.amount) || 0) * baseRatio);
    const ctx: FormulaContext = { ...baseFormulaCtx, fixed_amount: fixedAmt };
    const r = evaluateFormula(cfg, ctx);
    if (r.error && options?.savedContractOnly) throw new Error(`Invalid saved formula: ${r.error}`);
    return r.error ? null : r.amount;
  };

  // Periodic (quarterly / half-yearly / yearly) earnings with a formula accrue on the same
  // earned figures as the monthly lines, so a rate change reaches the accrual (owner 18-Dec).
  const deferredFormulaEarned: Record<string, number> = {};
  for (const d of resource.salaryDeferred ?? []) {
    if (d.held || !hasConfiguredFormula(d)) continue;
    const v = tryFormulaAmount(d);
    if (v != null) deferredFormulaEarned[d.name] = round2(Math.max(0, v));
  }

  // Pass 2: formula lines override the pass-1 pro-rated amount.
  const components: WageComponent[] = resource.components.map((c, idx) => {
    const fromFormula = tryFormulaAmount(c);
    const exact = fromFormula != null ? fromFormula : (componentEarnedAmounts[idx] ?? 0);
    const amount = c.roundOff ? Math.round(exact) : exact;
    return { ...c, name: c.name, amount };
  });

  // Paid Holiday line: when the caller provides a cash override (i.e. the
  // user entered a PH amount in Payroll Additions), use that exact rupee
  // value. Otherwise fall back to perDayRate × phCount derived from
  // attendance.
  const phOverride = options?.phOverrideAmount;
  const phAmount = phOverride != null && phOverride > 0
    ? round2(phOverride)
    : round2(perDayRate * phCount);
  if (phAmount > 0) {
    components.push({ name: "Paid Holiday", amount: phAmount, calcType: "fixed" });
  }

  // Overtime (statutory: Basic+DA / (baseDays × 8) × 2 × hours; here we
  // treat OT as days at basic/baseDays × 2). Fix: divisor now tracks the
  // contract's actual base-days rather than being hardcoded to 26, so a
  // 30-day contract doesn't underpay OT and a 26-day contract stays
  // backwards-compatible.
  const OT_DIVISOR = baseDays > 0 ? baseDays : 26;
  // Per-resource OT basis: the contract resource editor lets the user pick
  // exactly which wage components feed overtime (includeInOt). When at least
  // one component is explicitly selected we use that selection; otherwise we
  // fall back to the legacy basis (full contract gross minus uniform).
  const otSelected = resource.components.filter((c) => c.includeInOt !== false);
  let otBase: number;
  if (resource.otBasis === "gross") {
    otBase = Math.max(0, contractGross);
  } else if (resource.otBasis === "earned_gross") {
    // Earned gross this period: every earned line (incl. Paid Holiday and
    // employee additions), before the Extra Duty line itself is added.
    otBase = Math.max(0, components
      .reduce((s, c) => s + (Number(c.amount) || 0), 0));
  } else if (resource.otBasis !== "formula" && resource.components.length > 0 && otSelected.length === 0) {
    // Every component was explicitly unticked — honour it: no ED base.
    otBase = 0;
  } else if (otSelected.length > 0) {
    otBase = Math.max(
      0,
      // Lines flagged roundOff count at their rounded rupee value (Pages: 1,082.76 → 1,083).
      otSelected.reduce((s, c) => s + ((c as { roundOff?: boolean }).roundOff ? Math.round(Number(c.amount) || 0) : (Number(c.amount) || 0)), 0),
    );
  } else {
    const excludedFromOt = resource.components
      .filter((c) => /\buniform\b/i.test(canonicalComponentName(c.name)))
      .reduce((s, c) => s + (Number(c.amount) || 0), 0);
    otBase = Math.max(0, contractGross - excludedFromOt);
  }

  // Day rate is rounded to paise before multiplying (Pages register rule:
  // 25,180.17 / 26 = 968.47 → 3 ED days = 2,905.41).
  // "Day's pay ÷ N hours" (the salary's own OT): one OT duty is the post's hours at that hourly rate.
  const otRateHours = Number(resource.otRateHours) > 0 ? Number(resource.otRateHours) : 0;
  const otHoursFactor = otRateHours > 0 ? Math.max(1, Number(resource.otShiftHours) || 8) / otRateHours : 1;
  const otMult = (Number(resource.otMultiplier) > 0 ? Number(resource.otMultiplier) : 1) * otHoursFactor;
  let perDutyOt = round2((otBase / OT_DIVISOR) * otMult);
  if (resource.otBasis === "formula" && (resource.otFormula ?? "").trim()) {
    // Custom ED formula = rate per ED duty. Variables: earned components
    // (basic, da, hra…), earned_gross, gross, payroll_days, present.
    const edCtx: FormulaContext = { ...baseFormulaCtx };
    for (const c of [...resource.components, ...components]) {
      for (const key of formulaNameAliases(c.name)) {
        const slug = slugifyVar(key);
        if (slug) edCtx[slug] = 0;
      }
    }
    const taken = exactFormulaKeys(components.map((c) => c.name));
    components.forEach((c) => addFormulaContextAliases(edCtx, Number(c.amount) || 0, c.name, taken));
    edCtx.earned_gross = round2(components.reduce((s, c) => s + (Number(c.amount) || 0), 0));
    edCtx.fixed_gross = round2(contractGross);
    edCtx.payroll_days = OT_DIVISOR;
    try {
      const v = evaluateExpression(String(resource.otFormula), edCtx);
      perDutyOt = Number.isFinite(v) ? round2(Math.max(0, v)) : 0;
    } catch {
      perDutyOt = 0;
    }
  }
  if (resource.otBasis === "hourly") {
    // Custom per-hour ED rate: the guard is paid the hourly wage for every ED
    // hour; ESIC per hour is billed on the invoice only.
    perDutyOt = edPerDutyFromHourly(resource.otHourlyRate, resource.otShiftHours);
  }
  const otAmount = round2(perDutyOt * totals.otDays);
  const otDuties = totals.otDays;
  if (otAmount > 0) {
    components.push({ name: "Extra Duty", amount: otAmount, calcType: "fixed" });
  }

  // Extra Duty (ED) is a pure earning. Statutory / contractual deductions and
  // employer contributions are NEVER computed on ED wages, so every benefit
  // base uses the earned components WITHOUT the Extra Duty line.
  const benefitBaseComponents = components.filter(
    (c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name),
  );
  const earnedGrossExcludingEd = round2(
    benefitBaseComponents.reduce((s2, c) => s2 + (Number(c.amount) || 0), 0),
  );


  const earnedGross = round2(
    components.reduce((s, c) => s + (Number(c.amount) || 0), 0),
  );

  // Deductions/contributions evaluate after earnings, so give their formulas
  // the final earned figures: earned_gross = every earned line incl. Extra
  // Duty and Paid Holiday; fixed_gross = full-month contract gross.
  // REPLACE (not add to) the pass-1 component values — adding on top doubled
  // Basic/DA/HRA inside every deduction formula.
  for (const c of [...resource.components, ...components]) {
    for (const key of formulaNameAliases(c.name)) {
      const slug = slugifyVar(key);
      if (slug) baseFormulaCtx[slug] = 0;
    }
  }
  const earnedTaken = exactFormulaKeys(components.map((c) => c.name));
  components.forEach((c) => addFormulaContextAliases(baseFormulaCtx, Number(c.amount) || 0, c.name, earnedTaken));
  baseFormulaCtx.earned_gross = earnedGross;
  baseFormulaCtx.fixed_gross = round2(contractGross);
  baseFormulaCtx.ed_amount = otAmount;
  baseFormulaCtx.ph_amount = phAmount;
  const ratio = contractGross > 0 ? earnedGross / contractGross : 0;
  const earnedSalaryRatio = baseRatio;
  // Fixed (non-prorated) deduction/contribution names. These stay at the
  // contract amount regardless of attendance — e.g. Uniform Charges is a
  // flat monthly recovery, LWF is a flat statutory monthly contribution.
  // Management Fee is intentionally NOT fixed — it prorates by T Days
  // like other earnings/contributions.
  // A row is treated as a fixed (non-prorated) deduction/contribution when
  // its configured deduction_calc_type is 'fixed_amount'. Legacy fallback:
  // when the row has no flag set (older contracts), use the historical
  // name-based heuristic so reproductions remain identical.
  const isFixedItem = (i: BenefitLike) => {
    if (i.deductionCalcType === "fixed_amount") return true;
    if (i.deductionCalcType === "earned_salary") return false;
    if (options?.savedContractOnly) return i.calcType === "fixed" && i.fixedCalcMethod === "flat";
    const n = i.name;
    return (
      /\buniform\b/i.test(n) ||
      /\blwf\b/i.test(n) ||
      /labour\s*welfare/i.test(n)
    );
  };
  // Per-duty proration for fixed-amount components (e.g. WC Policy):
  //   perDuty = configuredAmount / baseDays
  //   amount  = perDuty × Σ(selected duty buckets from totals)
  const dutyBucketValue = (bucket: FixedDutyBucket): number => {
    switch (bucket) {
      case "p_days": return totals.pDays;
      case "ot_days": return totals.otDays;
      case "ph_days": return totals.phDays;
      case "other_paid_days": return totals.otherPaidDays;
      default: return 0;
    }
  };
  const computePerDutyAmount = (i: BenefitLike): number => {
    const configured = Number(i.amount) || 0;
    const buckets = perDutyBuckets(i.fixedDutyComponents);
    const totalDuties = buckets.reduce((s, b) => s + dutyBucketValue(b), 0);
    const divisor = resolveDivisor(i.fixedDutyDivisor);
    const perDuty = divisor > 0 ? configured / divisor : 0;
    return round2(perDuty * totalDuties);
  };
  const resolveFixedAmount = (i: BenefitLike): number => {
    if (i.fixedCalcMethod === "per_duty") return computePerDutyAmount(i);
    return round2(Number(i.amount) || 0);
  };
  const scaleItemsRespectingFixed = (items: BenefitLike[]): WageComponent[] =>
    items.map((i) => {
      const fromFormula = tryFormulaAmount(i);
      const amount = fromFormula != null
        ? fromFormula
        : i.fixedCalcMethod === "per_duty"
        ? computePerDutyAmount(i)
        : isFixedItem(i)
        ? resolveFixedAmount(i)
        : i.calcType === "percentage"
        ? benefitAmountFromConfig(i, benefitBaseComponents, resource.components, earnedSalaryRatio)
        : round2((Number(i.amount) || 0) * earnedSalaryRatio);
      return { ...i, name: i.name, amount };
    });

  const benefits = (resource.benefits ?? []).map((i) => {
    const fromFormula = tryFormulaAmount(i);
    const amount = fromFormula != null
      ? fromFormula
      : i.fixedCalcMethod === "per_duty"
      ? computePerDutyAmount(i)
      : round2((Number(i.amount) || 0) * ratio);
    return { ...i, name: i.name, amount } as WageComponent;
  });
  const deductionsScaled = scaleItemsRespectingFixed(resource.deductions);
  const employerContributionsScaled = scaleItemsRespectingFixed(resource.employerContributions);

  // Statutory defaults: EPF caps base at ₹15,000 unless the contract
  // explicitly overrides the cap. This ensures every EPF contribution
  // respects the PF wage ceiling without requiring admins to remember to
  // type 15000 in Cost Component Manager.
  // CAP POLICY: the contract / Cost Component Manager is the single source of
  // truth for wage ceilings. We NEVER inject a statutory ceiling the admin did
  // not configure — doing so made payroll silently diverge from the contract
  // (e.g. "EE-EPF NoCap" contracted at 12% of 15,246 = 1,829.52 but paid on a
  // phantom 15,000 ceiling = 1,800). Only percentage / base defaults are filled.
  const epfCapPolicy = options?.epfCapEnabled;
  const applyEpfDefaults = (i: BenefitLike | undefined): BenefitLike | undefined => {
    if (!i) return i;
    if (hasConfiguredFormula(i)) return i;
    return {
      ...i,
      // Unit-level cap policy wins when set: capped units get the ₹15,000
      // ceiling even if the contract line omits it; no-cap units drop any
      // configured ceiling so EPF is paid on the full base.
      capAmount:
        epfCapPolicy === true
          ? (Number(i.capAmount) > 0 ? i.capAmount : EPF_WAGE_CEILING)
          : epfCapPolicy === false
          ? 0
          : i.capAmount,
      calcType: i.calcType ?? "percentage",
      percentage: Number(i.percentage) > 0 ? i.percentage : i.calcType === "percentage" ? 12 : i.percentage,
      baseComponents:
        Array.isArray(i.baseComponents) && i.baseComponents.length > 0
          ? i.baseComponents
          : [{ label: "Basic", operator: "+" }, { label: "DA", operator: "+" }],
    };
  };

  const findEpf = (items: BenefitLike[]) =>
    items.find((i) => EPF_NAME_RE.test(i.name));
  const employeeEpfItem = applyEpfDefaults(findEpf(resource.deductions));
  const employerEpfItem = applyEpfDefaults(findEpf(resource.employerContributions));
  const employeeEpfAmount = benefitAmountFromConfig(
    employeeEpfItem,
    benefitBaseComponents,
    resource.components,
    earnedSalaryRatio,
  );
  const employerEpfAmount = benefitAmountFromConfig(
    employerEpfItem,
    benefitBaseComponents,
    resource.components,
    earnedSalaryRatio,
  );

  // Only the FIRST EPF-named row carries the statutory amount; any other
  // EPF-named rows are zeroed so a contract listing multiple EPF lines
  // can't double-deduct.
  // CUSTOM-FORMULA WINS: rows whose contract line carries an explicit
  // formula_expression keep that evaluated amount; statutory EPF only
  // applies to plain (formula-less) EPF rows.
  const applyEpfRule = (items: WageComponent[], amount: number) => {
    let placed = false;
    return items.map((i) => {
      if (!EPF_NAME_RE.test(i.name)) return i;
      if (hasConfiguredFormula(i)) return i;
      if (placed) return { ...i, amount: 0 };
      placed = true;
      return { ...i, amount };
    });
  };

  // ---- Statutory Bonus (Payment of Bonus Act) ----
  // Rule: 8.33% of the configured base. Per CAP POLICY above, the ₹7,000
  // statutory salary cap is applied ONLY when the contract line configures it;
  // it is never auto-injected (that was making "Bonus SP" pay 583.10 instead of
  // the contracted 1,269.99 on a full 26/26 month).
  const applyBonusDefaults = (i: BenefitLike | undefined): BenefitLike | undefined => {
    if (!i) return i;
    if (hasConfiguredFormula(i)) return i;
    return {
      ...i,
      calcType: i.calcType ?? "percentage",
      percentage: Number(i.percentage) > 0 ? i.percentage : BONUS_RATE_MIN * 100,
      baseComponents:
        Array.isArray(i.baseComponents) && i.baseComponents.length > 0
          ? i.baseComponents
          : [{ label: "Basic", operator: "+" }, { label: "DA", operator: "+" }],
    };
  };

  const findBonus = (items: BenefitLike[]) =>
    items.find((i) => BONUS_NAME_RE.test(i.name));
  const employeeBonusItem = applyBonusDefaults(findBonus(resource.deductions));
  const employerBonusItem = applyBonusDefaults(findBonus(resource.employerContributions));
  const employeeBonusAmount = benefitAmountFromConfig(
    employeeBonusItem,
    benefitBaseComponents,
    resource.components,
    earnedSalaryRatio,
  );
  const employerBonusAmount = benefitAmountFromConfig(
    employerBonusItem,
    benefitBaseComponents,
    resource.components,
    earnedSalaryRatio,
  );
  const applyBonusRule = (items: WageComponent[], amount: number) => {
    let placed = false;
    return items.map((i) => {
      if (!BONUS_NAME_RE.test(i.name)) return i;
      if (hasConfiguredFormula(i)) return i;
      if (placed) return { ...i, amount: 0 };
      placed = true;
      return { ...i, amount };
    });
  };

  // ---- Statutory Gratuity (Payment of Gratuity Act) ----
  // Rule: 4.81% (= 15/26/12) of Basic+DA, no statutory cap on monthly
  // accrual. Only employer-side; auto-fills percentage when contract line
  // is a plain percentage row without an explicit value.
  const applyGratuityDefaults = (i: BenefitLike | undefined): BenefitLike | undefined => {
    if (!i) return i;
    if (hasConfiguredFormula(i)) return i;
    return {
      ...i,
      calcType: i.calcType ?? "percentage",
      percentage: Number(i.percentage) > 0 ? i.percentage : GRATUITY_RATE * 100,
      baseComponents:
        Array.isArray(i.baseComponents) && i.baseComponents.length > 0
          ? i.baseComponents
          : [{ label: "Basic", operator: "+" }, { label: "DA", operator: "+" }],
    };
  };
  const findGratuity = (items: BenefitLike[]) =>
    items.find((i) => GRATUITY_NAME_RE.test(i.name));
  const employerGratuityItem = applyGratuityDefaults(findGratuity(resource.employerContributions));
  const employerGratuityAmount = benefitAmountFromConfig(
    employerGratuityItem,
    benefitBaseComponents,
    resource.components,
    earnedSalaryRatio,
  );
  const applyGratuityRule = (items: WageComponent[], amount: number) => {
    let placed = false;
    return items.map((i) => {
      if (!GRATUITY_NAME_RE.test(i.name)) return i;
      if (hasConfiguredFormula(i)) return i;
      if (placed) return { ...i, amount: 0 };
      placed = true;
      return { ...i, amount };
    });
  };



  // ---- Statutory ESI override ----
  // Rule: ESI is computed on earned Gross minus earned Washing and
  // Conveyance allowances. Employee share = 0.75%, employer share = 3.25%.
  // Applied to any row whose name contains "ESI".
  const findEsi = (items: BenefitLike[]) => items.find((i) => ESI_NAME_RE.test(i.name));
  const employeeEsiItem = findEsi(resource.deductions);
  const employerEsiItem = findEsi(resource.employerContributions);
  const esi = calculateEsiAmounts(earnedGrossExcludingEd, benefitBaseComponents, {
    employeePct: Number(employeeEsiItem?.percentage) || 0.75,
    employerPct: Number(employerEsiItem?.percentage) || 3.25,
    ceiling:
      Number(employeeEsiItem?.capAmount) ||
      Number(employerEsiItem?.capAmount) ||
      ESI_EARNED_GROSS_CEILING,
  });
  // ESIC eligibility ignores Extra Duty (overtime) wages — a guard is not
  // pushed out of ESI just because he worked extra duties. One shared rule
  // (`esiCeilingDecision`) so the contract salary screen and payroll agree.
  const { above: esiAboveCeiling, hasSavedCeiling: hasSavedEsiCeiling } = esiCeilingDecision({
    deductions: resource.deductions,
    employerContributions: resource.employerContributions,
    rateComponents: resource.components,
    earnedComponents: benefitBaseComponents,
    earnedGrossExcludingEd,
    savedContractOnly: !!options?.savedContractOnly,
  });

  const deductions = options?.savedContractOnly ? deductionsScaled : applyBonusRule(
    applyEsiRule(
      applyEpfRule(deductionsScaled, employeeEpfAmount),
      esi.employee,
      "ESI Employee Contribution",
      esiAboveCeiling,
    ),
    employeeBonusAmount,
  );
  const employerContributions = options?.savedContractOnly ? employerContributionsScaled : applyGratuityRule(
    applyBonusRule(
      applyEsiRule(
        applyEpfRule(employerContributionsScaled, employerEpfAmount),
        esi.employer,
        "ESI Employer Contribution",
        esiAboveCeiling,
      ),
      employerBonusAmount,
    ),
    employerGratuityAmount,
  );

  // ---- EPF wage-ceiling clamp ----
  // No EPF line (employee or employer, however it is configured — percentage,
  // formula or flat) may ever exceed its percentage applied to the PF wage
  // ceiling. Unit policy `epfCapEnabled === false` opts out of the ceiling.
  const clampEpf = (items: WageComponent[], contractItems: BenefitLike[]): WageComponent[] => {
    if (options?.savedContractOnly || epfCapPolicy === false) return items;
    return items.map((i) => {
      if (!EPF_NAME_RE.test(i.name)) return i;
      const src = contractItems.find((c) => EPF_NAME_RE.test(c.name));
      // A contract formula without a configured ceiling is uncapped on
      // purpose (e.g. Pages "PF limit off"); its own min(...) handles caps.
      if (src && hasConfiguredFormula(src) && !(Number(src.capAmount) > 0)) return i;
      const ceiling = Number(src?.capAmount) > 0 ? Number(src?.capAmount) : EPF_WAGE_CEILING;
      const pct = Number(src?.percentage) > 0 ? Number(src?.percentage) : 12;
      const maxAmount = Number(src?.capFlatAmount) > 0
        ? round2(Number(src?.capFlatAmount))
        : round2((pct * ceiling) / 100);
      return i.amount > maxAmount ? { ...i, amount: maxAmount } : i;
    });
  };

  // Extra-duty-only lines (no regular earnings in this window) carry NO
  // deductions and NO employer contributions at all.
  const edOnly = earnedGrossExcludingEd <= 0 && earnedGross > 0;
  // Per-line rounding chosen on the contract: roundOff = nearest rupee,
  // roundMode "up" = next rupee (statutory ESI style), "nearest" = nearest.
  const roundFlagged = (items: WageComponent[], contractItems: BenefitLike[]): WageComponent[] =>
    items.map((i) => {
      const src = contractItems.find((c) => c.name === i.name) as (BenefitLike & { roundMode?: string }) | undefined;
      // Only the line's own "Round off" tick rounds; imported roundMode and the
      // old "Round ESI up" switch no longer round anything (owner 20-Dec).
      const mode: string | null = null;
      const raw = Number(i.amount) || 0;
      const roundOff = i.roundOff ?? src?.roundOff ?? null;
      const rounded = roundLineAmount(raw, mode, roundOff);
      return rounded === raw && !mode && !roundOff
        ? i
        : { ...i, amount: rounded, roundMode: mode ?? null, roundOff, preRoundAmount: raw };
    });
  // Professional Tax is a slab on the person's monthly gross (Extra Duty
  // included), so an ED-only line still keeps the contract's PT row; the slab
  // amount is filled later by applyPtToWageComputation (Pages does the same).
  const applySavedEsiEligibility = (items: WageComponent[]) => options?.savedContractOnly && hasSavedEsiCeiling && esiAboveCeiling
    ? zeroEsiAboveCeiling(items)
    : items;
  const finalDeductions = edOnly
    ? deductions.filter((d) => PT_NAME_RE.test(d.name) && !hasConfiguredFormula(d)).map((d) => ({ ...d, amount: 0 }))
    : roundFlagged(applySavedEsiEligibility(clampEpf(deductions, resource.deductions)), resource.deductions);
  let finalEmployerContributions = edOnly
    ? []
    : roundFlagged(applySavedEsiEligibility(clampEpf(employerContributions, resource.employerContributions)), resource.employerContributions);

  // ---- ESI on Extra Duty (only when the contract role switches it on) ----
  // Formula variables are the Extra Duty share of each pay item: with
  // "Selected components" each ticked item's share is amount ÷ payroll days ×
  // multiplier × ED days; other ED bases split the ED amount across pay items
  // by their contract amounts. gross / earned_gross / ed_amount = ED amount.
  // PF and PT are never charged on ED.
  if (resource.otEsi?.enabled && otAmount > 0 && !esiAboveCeiling) {
    const edCtx: FormulaContext = { ...baseFormulaCtx };
    for (const c of [...resource.components, ...components]) {
      for (const key of formulaNameAliases(c.name)) {
        const slug = slugifyVar(key);
        if (slug) edCtx[slug] = 0;
      }
    }
    const shareSrc = resource.otBasis === "components" || !resource.otBasis
      ? resource.components.filter((c) => c.includeInOt !== false)
      : resource.components.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name));
    const srcTotal = shareSrc.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const shares = shareSrc.map((c) => ({
      name: c.name,
      amount: resource.otBasis === "components" || !resource.otBasis
        ? round2(((Number(c.amount) || 0) / OT_DIVISOR) * otMult * totals.otDays)
        : srcTotal > 0 ? round2(((Number(c.amount) || 0) / srcTotal) * otAmount) : 0,
    }));
    const shareTaken = exactFormulaKeys(shares.map((c) => c.name));
    shares.forEach((c) => addFormulaContextAliases(edCtx, c.amount, c.name, shareTaken));
    edCtx.gross = otAmount;
    edCtx.earned_gross = otAmount;
    edCtx.ed_amount = otAmount;
    edCtx.fixed_gross = round2(contractGross);
    edCtx.payroll_days = OT_DIVISOR;
    const edEsiLine = (formula: string | null | undefined, name: string): WageComponent | null => {
      if (!(formula ?? "").trim()) return null;
      let v = 0;
      try { v = evaluateExpression(String(formula), edCtx); } catch { v = 0; }
      if (!Number.isFinite(v) || v <= 0) return null;
      const raw = round2(v);
      return { name, amount: raw, calcType: "fixed", preRoundAmount: raw, edEsi: true } as WageComponent;
    };
    const ee = edEsiLine(resource.otEsi.eeFormula, "EE ESI on Extra Duty");
    const er = edEsiLine(resource.otEsi.erFormula, "ER ESI on Extra Duty");
    if (ee) finalDeductions.push(ee);
    if (er) finalEmployerContributions.push(er);
  }
  // Reliever / management fee (service charges) are computed with the rate card (their formulas
  // may use Total CTC) but are billed margin — never an employer contribution.
  const billingAddOns = finalEmployerContributions.filter(isBillingAddOn);
  finalEmployerContributions = finalEmployerContributions.filter((d) => !isBillingAddOn(d));
  const totalDeductions = finalDeductions.reduce((s, d) => s + d.amount, 0);
  const totalEmployerContributions = finalEmployerContributions.reduce(
    (s, d) => s + d.amount,
    0,
  );

  const netPay = Math.max(0, round2(earnedGross - totalDeductions));
  const employerCost =
    round2(earnedGross + totalEmployerContributions);

  return {
    contractGross,
    perDayRate: round2(perDayRate),
    baseDays,
    earnedGross,
    ratio,
    components,
    benefits,
    deductions: finalDeductions,
    employerContributions: finalEmployerContributions,
    billingAddOns,
    ...(Object.keys(deferredFormulaEarned).length ? { deferredFormulaEarned } : {}),
    totalBillingAddOns: round2(billingAddOns.reduce((s, d) => s + d.amount, 0)),
    totalDeductions: round2(totalDeductions),
    totalEmployerContributions: round2(totalEmployerContributions),
    netPay,
    employerCost,
    otBaseAmount: round2(otBase),
    perDutyOtAmount: round2(perDutyOt),
    otDuties: round2(otDuties),
    totalOtAmount: otAmount,
  };
}

/** Whole rupees only when there are no paise (₹10.30, never ₹10.3). */
export const fmtINR: (n: number) => string = formatMoney;

// ---- Per-employee allowances (additions) ----
// A person-specific allowance (e.g. CCTV duty ₹2,000) is paid on top of the
// contract rate. `prorate` pays it by present days over the contract day base;
// `countsForPf` adds it to the EPF wage within any configured ceiling;
// `countsForEsi=false` keeps it out of the ESI base.
export type EmployeeAllowance = {
  name: string;
  amount: number;
  prorate?: boolean;
  countsForPf?: boolean;
  countsForEsi?: boolean;
  /** Custom formula worked out per employee at payroll time (overrides amount/prorate). */
  formula?: string | null;
  /** Values entered on the addition, available to the formula as amount/days/per_day. */
  inputs?: { amount?: number; days?: number; per_day?: number };
};

/** Payroll figures a formula addition can use, per employee and period. */
export type AdditionFormulaPeriod = {
  ot?: number;
  ph?: number;
  wo?: number;
  payable_days?: number;
  days_in_month?: number;
};

export function additionFormulaContext(
  a: EmployeeAllowance,
  wages: Pick<WageComputation, "baseDays" | "contractGross" | "earnedGross" | "perDayRate" | "components">,
  presentDays: number,
  period: AdditionFormulaPeriod = {},
): Record<string, number> {
  const ctx: Record<string, number> = {};
  for (const c of wages.components ?? []) {
    const key = String(c.name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (key) ctx[key] = (ctx[key] ?? 0) + (Number(c.amount) || 0);
  }
  const findComp = (re: RegExp) => (wages.components ?? []).filter((c) => re.test(c.name)).reduce((s, c) => s + (Number(c.amount) || 0), 0);
  if (ctx.basic === undefined) ctx.basic = findComp(/\bbasic\b/i);
  if (ctx.da === undefined) ctx.da = findComp(/\bda\b|dearness/i);
  const base = Number(wages.baseDays) || 0;
  Object.assign(ctx, {
    amount: Number(a.inputs?.amount ?? a.amount) || 0,
    days: Number(a.inputs?.days) || 0,
    per_day: Number(a.inputs?.per_day) || 0,
    present: presentDays,
    worked: presentDays,
    ot: Number(period.ot) || 0,
    ph: Number(period.ph) || 0,
    wo: Number(period.wo) || 0,
    payable_days: Number(period.payable_days ?? presentDays) || 0,
    payroll_days: base,
    working_days: base,
    fixed_days: base,
    days_in_month: Number(period.days_in_month) || 0,
    gross: Number(wages.contractGross) || 0,
    earned_gross: Number(wages.earnedGross) || 0,
    per_day_rate: Number(wages.perDayRate) || 0,
  });
  return ctx;
}

export function allowancePayable(a: EmployeeAllowance, presentDays: number, baseDays: number): number {
  const amt = Number(a.amount) || 0;
  if (!a.prorate) return round2(amt);
  if (!(baseDays > 0)) return 0;
  return round2(amt * Math.min(1, Math.max(0, presentDays) / baseDays));
}

/** Rate and most for one month of an EPF line written as a formula: "min(basic + da, 15000) * 0.12" → 12%, ₹1,800. */
function pfFormulaRate(it: WageComponent): { rate: number; limit: number } | null {
  const cfg = parseFormulaConfig(it.formulaMode, it.formulaExpression);
  if (!cfg) return null;
  try {
    const expr = cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression;
    const vars = expressionVariables(expr);
    const at = (on: string[], v: number) => evaluateExpression(expr, Object.fromEntries(vars.map((k) => [k, on.includes(k) ? v : 0])));
    const rate = Math.max(0, ...vars.map((k) => (at([k], 200) - at([k], 100)) / 100));
    if (!(rate > 0 && rate < 0.5)) return null;
    const top = at(vars, 1e8);
    return { rate, limit: Math.abs(at(vars, 2e8) - top) < 0.005 ? top : 0 };
  } catch { return null; }
}

function addToPfLine(items: WageComponent[], extra: number): WageComponent[] {
  if (!(extra > 0)) return items;
  let done = false;
  return items.map((it) => {
    if (done || !EPF_NAME_RE.test(it.name) || /\beps\b|pension|admin|edli/i.test(it.name)) return it;
    const pct = Number(it.percentage) || 0;
    if (!(pct > 0)) {
      const f = pfFormulaRate(it);
      if (!f) return it;
      done = true;
      const now = Number(it.preRoundAmount ?? it.amount) || 0;
      const more = f.limit > 0 ? Math.min(extra * f.rate, Math.max(0, f.limit - now)) : extra * f.rate;
      const line = addToRoundedLine(it, more);
      return it.roundMode || it.roundOff ? line : { ...line, amount: round2(line.amount) };
    }
    done = true;
    const cap = Number(it.capAmount) || 0;
    const currentBase = (Number(it.preRoundAmount ?? it.amount) || 0) / (pct / 100);
    const room = cap > 0 ? Math.max(0, cap - currentBase) : extra;
    const added = addToRoundedLine(it, Math.min(extra, room) * (pct / 100));
    return it.roundMode || it.roundOff ? added : { ...added, amount: round2(added.amount) };
  });
}

/** Adds PF on PF-eligible allowances and recomputes totals. ESI is handled by applyEsiToWageComputation. */
export function applyAllowancePf(wages: WageComputation, pfAllowance: number): WageComputation {

  const deductions = addToPfLine(wages.deductions, pfAllowance);
  const employerContributions = addToPfLine(wages.employerContributions, pfAllowance);
  const totalDeductions = round2(deductions.reduce((s, d) => s + d.amount, 0));
  const totalEmployerContributions = round2(employerContributions.reduce((s, d) => s + d.amount, 0));
  return {
    ...wages,
    deductions,
    employerContributions,
    totalDeductions,
    totalEmployerContributions,
    netPay: Math.max(0, round2(wages.earnedGross - totalDeductions)),
    employerCost: round2(wages.earnedGross + totalEmployerContributions),
  };
}

/**
 * Folds per-employee additions into one payslip line, the same way on every
 * screen (payroll register, invoice, live deductions):
 * - each addition is paid via `allowancePayable` (optional day proration);
 * - all of them add to earned gross;
 * - ESI-eligible ones (`countsForEsi !== false`) add to the ESI wage, including
 *   contract ESI lines that use their own formula;
 * - PF-eligible ones (`countsForPf`) add to the EPF wage within its ceiling.
 */
export function applyEmployeeAdditions(
  wages: WageComputation,
  adds: EmployeeAllowance[],
  presentDays: number,
  opts: { isDisabled?: boolean; period?: AdditionFormulaPeriod } = {},
): { wages: WageComputation; additions: { name: string; amount: number }[] } {
  const payable = adds
    .map((a) => ({
      ...a,
      amount: a.formula && a.formula.trim()
        ? Math.max(0, round2(evaluateExpression(a.formula, additionFormulaContext(a, wages, presentDays, opts.period))))
        : allowancePayable(a, presentDays, wages.baseDays),
    }))
    .filter((a) => a.amount > 0);
  const sum = (list: typeof payable) => round2(list.reduce((s, a) => s + a.amount, 0));
  const addTotal = sum(payable);
  // Arrears of an earlier month bring their own PF / ESIC correction lines, so they never add to this month's.
  const nonEsiTotal = sum(payable.filter((a) => a.countsForEsi === false || isPreviousPeriodLine(a.name)));
  const esiTotal = round2(addTotal - nonEsiTotal);
  const pfTotal = sum(payable.filter((a) => a.countsForPf && !isPreviousPeriodLine(a.name)));
  const fullGross = round2(wages.earnedGross + addTotal);
  let w = applyEsiToWageComputation(
    { ...wages, earnedGross: round2(fullGross - nonEsiTotal) },
    { isDisabled: opts.isDisabled, extraEsiWage: esiTotal },
  );
  w = applyAllowancePf({ ...w, earnedGross: fullGross }, pfTotal);
  return { wages: w, additions: payable.map((a) => ({ name: a.name, amount: a.amount })) };
}

/** Former "Round ESI up" pass — kept as a no-op so callers stay unchanged (owner 20-Dec: no automatic rounding). */
export function roundEsiUp(wages: WageComputation): WageComputation {
  // No automatic rounding (owner 20-Dec): ESI stays exact to the paisa.
  return wages;
}

/**
 * Final gross is paid in whole rupees (Pages Payroll rule): pay items keep
 * paise, the summed gross rounds to the nearest rupee (₹0.50 goes up) and net
 * pay = rounded gross − deductions. Deductions are worked out on the exact
 * pay items, before this rounding.
 */
/**
 * Month (1-12) whose LWF schedule applies to a pay window: the period END
 * month, matching PT and the compliance ledger (26 May–25 Jun is June).
 * Shared by payroll and invoicing so both apply LWF to the same window.
 */
export function lwfPeriodMonth(end: string): number {
  return Number(String(end).slice(5, 7));
}

/** Whole-rupee rounding used for the final gross (₹0.50 goes up). */
export function roundGrossRupees(exact: number): number {
  return Math.floor((Number(exact) || 0) + 0.5 + 1e-9);
}

export function roundFinalGross(wages: WageComputation): WageComputation {
  const exact = Number(wages.earnedGross) || 0;
  const gross = roundGrossRupees(exact);
  if (Math.abs(gross - exact) < 1e-9) return wages;
  return {
    ...wages,
    earnedGross: gross,
    netPay: Math.max(0, round2(gross - (Number(wages.totalDeductions) || 0))),
    employerCost: round2((Number(wages.employerCost) || 0) + (gross - exact)),
  };
}
