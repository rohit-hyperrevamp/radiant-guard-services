import { roleQuantity } from "@/lib/role-quantity";
import { normShift } from "@/lib/shift-resources";
import { normalizeBaseComponents, normalizeFormulaLineBases } from "@/lib/base-components";
import { payoutOf, salaryLinesFromJson as salaryLinesFromJsonOf, salaryLinesToJson, type PayoutCycle, type SalaryOt } from "@/lib/salary-structure";
import {
  applyCtcPass,
  refreshBillingAddOns,
  formulaReferencesBillingBase,
  isBillingAddOn,
  isMgmtFeeLine,
  isRelieverLine,
} from "@/lib/contract-billing-addons";
import { standardPayItemName } from "@/lib/pay-item-names";
import { normalizeOtEsi, esiCeilingDecision, zeroEsiAboveCeiling, type OtEsiSetting } from "@/lib/payroll-calc";
import { evaluateFormula, parseFormulaConfig, presetToExpression, slugifyVar, type FormulaContext } from "@/lib/formula-engine";
import { contractBillingTotals } from "@/lib/contract-rate-display";

export type AllowanceType = {
  id: string;
  name: string;
  displayName: string;
  shortName: string;
  isDefault: boolean;
  calcType: "fixed" | "percentage";
  percentage: number;
  baseComponents: { label: string; operator: "+" | "-" }[];
  capAmount: number | null;
  includeInOt: boolean;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  fixedCalcMethod?: "flat" | "per_duty";
  fixedDutyComponents?: ("p_days" | "ot_days" | "ph_days" | "other_paid_days")[];
  fixedDutyDivisor?: "base_days" | "days_in_month" | "payable_days" | "fixed_26";
};

export type ResourceComponent = {
  allowanceId: string;
  /** A reliever / fee placed in earnings keeps its master id. */
  costComponentId?: string | null;
  name: string;
  amount: number;
  calcType?: "fixed" | "percentage";
  includeInOt?: boolean;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  fixedCalcMethod?: "flat" | "per_duty";
  fixedDutyComponents?: ("p_days" | "ot_days" | "ph_days" | "other_paid_days")[];
  fixedDutyDivisor?: "base_days" | "days_in_month" | "payable_days" | "fixed_26";
  /** Round this line to the nearest rupee (contract, payroll and invoice). */
  roundOff?: boolean;
  /** Exact manual amount kept while roundOff is on, restored when it is turned off. */
  unroundedAmount?: number | null;
  /** Edited on this contract: the master never overwrites this line again. */
  contractOverride?: boolean;
  /** Salary (payroll) rule — absent = paid as billed (salary-structure). */
  /** Salary structure only: when this earning is paid (default monthly). */
  payout?: PayoutCycle | null;
  /** false = a reliever / management fee placed here as an ordinary line (counts in this section). */
  billingAddOn?: boolean;
};

export type FixedCalcMethod = "flat" | "per_duty";
export type FixedDutyBucket = "p_days" | "ot_days" | "ph_days" | "other_paid_days";
export type FixedDutyDivisor = "base_days" | "days_in_month" | "payable_days" | "fixed_26";

export type BenefitItem = {
  costComponentId: string;
  name: string;
  calcType: "percentage" | "fixed";
  percentage: number;
  baseComponents: { label: string; operator: "+" | "-" }[];
  capAmount: number | null;
  capFlatAmount: number | null;
  amount: number; // computed (percentage) or manual (fixed)
  state: string;
  deductionCalcType?: "earned_salary" | "fixed_amount";
  fixedCalcMethod?: FixedCalcMethod;
  fixedDutyComponents?: FixedDutyBucket[];
  fixedDutyDivisor?: FixedDutyDivisor;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  /** Round this line to the nearest rupee (contract, payroll and invoice). */
  roundOff?: boolean;
  /** Exact manual amount kept while roundOff is on, restored when it is turned off. */
  unroundedAmount?: number | null;
  /** Edited on this contract: the master never overwrites this line again. */
  contractOverride?: boolean;
  /** Salary (payroll) rule — absent = paid as billed (salary-structure). */
  /** Salary structure only: when this earning is paid (default monthly). */
  payout?: PayoutCycle | null;
  /** false = a reliever / management fee placed here as an ordinary line (counts in this section). */
  billingAddOn?: boolean;
};

/** Toggle round-off on a line; manual amounts keep their exact value for un-toggling. */
export function toggleLineRoundOff<T extends { amount: number; roundOff?: boolean; unroundedAmount?: number | null }>(
  item: T,
  isComputed: boolean,
): T {
  const on = !item.roundOff;
  if (isComputed) return { ...item, roundOff: on, unroundedAmount: null };
  if (on) return { ...item, roundOff: true, unroundedAmount: Number(item.amount) || 0, amount: Math.round(Number(item.amount) || 0) };
  return { ...item, roundOff: false, amount: item.unroundedAmount ?? item.amount, unroundedAmount: null };
}


export type ContractResource = {
  id?: string;
  designationId: string;
  roleKey?: string | null;
  serviceTypeId: string;
  quantity: number;
  shiftHours: number;
  components: ResourceComponent[];
  payrollDayBaseId: string | null;
  billingDayBaseId: string | null;
  invoicePresentCap?: boolean;
  /** "Weekly off (WO) is paid", one switch per side: billing = the invoice counts it, salary = payroll counts it. undefined = not read (save leaves it). */
  billingWoPaid?: boolean;
  salaryWoPaid?: boolean;
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  /** Round the final billing rate (Total CTC + reliever + management fee) to the nearest rupee. */
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
  /** Extra Duty multiplier (Pages "2X"): ED per duty = ED base ÷ payroll days × this. */
  otMultiplier?: number;
  otBasis?: "components" | "gross" | "earned_gross" | "formula" | "hourly";
  otFormula?: string;
  /** otBasis "hourly": ED wage per hour and ESIC per hour billed on top. */
  otHourlyRate?: number | null;
  otHourlyEsic?: number | null;
  /** Invoice only: per-duty Extra Duty billing rate formula (blank = the usual ED rate). */
  invoiceEdRateFormula?: string | null;
  invoiceDayRateFormula?: string | null;
  /** Invoice only: show this role's Extra Duty per hour. */
  invoiceEdPerHour?: boolean;
  /** Invoice only: printed text of this role's Extra Duty line ({monthly} = monthly rate). */
  invoiceEdLabel?: string | null;
  /** Payroll-only lines (own amounts/formulas, periodic payouts). null = salary follows billing. */
  salaryStructure?: SalaryLines | null;
  /** Rates by experience: this role's band (null = not banded). undefined = not read (save leaves it). */
  experienceBand?: "regular" | "increment" | null;
  /** Designation of the partner role (the other band) in the same contract. */
  experiencePairDesignationId?: string | null;
  /** Optional ESI charged on the Extra Duty amount (client exception). */
  otEsi?: OtEsiSetting | null;
};

export function cloneBenefitItem(item: BenefitItem): BenefitItem {
  return {
    ...item,
    percentage: Number(item.percentage) || 0,
    amount: Number(item.amount) || 0,
    baseComponents: normalizeBaseComponents(item.baseComponents),
    capAmount: item.capAmount == null ? null : Number(item.capAmount),
    capFlatAmount: item.capFlatAmount == null ? null : Number(item.capFlatAmount),
  };
}

export function cloneContractResource(resource: ContractResource): ContractResource {
  return refreshBillingAddOns({
    id: resource.id,
    designationId: resource.designationId,
    roleKey: resource.roleKey ?? null,
    serviceTypeId: resource.serviceTypeId,
    quantity: roleQuantity(resource.quantity),
    shiftHours: normShift(Number(Number(resource.shiftHours))),
    components: (resource.components ?? []).map((c) => ({
      ...c,
      amount: Number(c.amount) || 0,
    })),
    payrollDayBaseId: resource.payrollDayBaseId ?? null,
    billingDayBaseId: resource.billingDayBaseId ?? null,
    invoicePresentCap: resource.invoicePresentCap === true,
    billingWoPaid: resource.billingWoPaid,
    salaryWoPaid: resource.salaryWoPaid,
    benefits: (resource.benefits ?? []).map(cloneBenefitItem),
    deductions: (resource.deductions ?? []).map(cloneBenefitItem),
    employerContributions: (resource.employerContributions ?? []).map(cloneBenefitItem),
    roundOffFinal: resource.roundOffFinal === true,
    roundOffTotals: { ...(resource.roundOffTotals ?? {}) },
    otMultiplier: Number(resource.otMultiplier) > 0 ? Number(resource.otMultiplier) : 1,
    otBasis: resource.otBasis ?? "components",
    otFormula: resource.otFormula ?? "",
    otHourlyRate: resource.otBasis === "hourly" ? Number(resource.otHourlyRate) || 0 : null,
    otHourlyEsic: resource.otBasis === "hourly" ? Number(resource.otHourlyEsic) || 0 : null,
    otEsi: resource.otEsi?.enabled ? { ...resource.otEsi } : null,
    invoiceEdRateFormula: resource.invoiceEdRateFormula?.trim() || null,
    invoiceDayRateFormula: resource.invoiceDayRateFormula?.trim() || null,
    invoiceEdPerHour: resource.invoiceEdPerHour === true,
    invoiceEdLabel: resource.invoiceEdLabel?.trim() || null,
    salaryStructure: resource.salaryStructure ? cloneSalaryLines(resource.salaryStructure) : null,
    experienceBand: resource.experienceBand,
    experiencePairDesignationId: resource.experiencePairDesignationId,
  });
}

export function serializeContractResources(resources: ContractResource[]): string {
  return JSON.stringify(resources.map(cloneContractResource));
}

export type PayrollDayBase = {
  id: string;
  name: string;
  code: string;
  method: "actual_days" | "fixed_days" | "actual_minus_weekly_off" | "custom_weekdays" | "fixed_annual_average" | "actual_minus_days";
  fixedDays: number | null;
  weeklyOffDay: number | null;
  includedWeekdays: number[] | null;
  enabled: boolean;
  sortOrder: number;
  /** "Fixed 26 — Sunday top-up": Sundays fill a short month up to the fixed days. */
  weeklyOffTopUp?: boolean;
};

export type CostComponentOption = {
  id: string;
  name: string;
  code?: string;

  calcType: "percentage" | "fixed";
  percentage: number;
  baseComponents: { label: string; operator: "+" | "-" }[];
  capAmount: number | null;
  capFlatAmount: number | null;
  amount: number | null;
  state: string;
  description: string;
  party: "employee" | "employer" | "both";
  deductionCalcType: "earned_salary" | "fixed_amount";
  fixedCalcMethod: FixedCalcMethod;
  fixedDutyComponents: FixedDutyBucket[];
  fixedDutyDivisor: FixedDutyDivisor;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
};

/** One saved contract_resources row → ContractResource (also used by the rate audit). */
/** A role as its contract_resources row (without contract_id / sort_order) — the one mapping used by the
 *  contract save and by Sales proposals built with the same editor (copied into the contract as built). */
export function contractResourceToRow(r: ContractResource) {
  return {
    designation_id: r.designationId || null,
    role_key: r.roleKey || null,
    service_type_id: r.serviceTypeId || null,
    quantity: r.quantity,
    shift_hours: normShift(Number(r.shiftHours)),
    components: r.components,
    gross: r.components.reduce((s, c) => s + (Number(c.amount) || 0), 0),
    payroll_day_base_id: r.payrollDayBaseId || null,
    billing_day_base_id: r.billingDayBaseId || null,
    invoice_present_cap: r.invoicePresentCap === true,
    ...(r.billingWoPaid === undefined ? {} : { billing_wo_paid: r.billingWoPaid }),
    ...(r.salaryWoPaid === undefined ? {} : { salary_wo_paid: r.salaryWoPaid }),
    benefits: r.benefits,
    deductions: r.deductions,
    employer_contributions: r.employerContributions,
    round_off_final: r.roundOffFinal === true,
    round_off_totals: r.roundOffTotals ?? {},
    ot_multiplier: Number(r.otMultiplier) > 0 ? Number(r.otMultiplier) : 1,
    ot_basis: r.otBasis ?? "components",
    ot_formula: r.otBasis === "formula" ? (r.otFormula ?? "").trim() || null : null,
    ot_esi: r.otEsi?.enabled ? r.otEsi : null,
    ot_hourly_rate: r.otBasis === "hourly" ? Number(r.otHourlyRate) || 0 : null,
    ot_hourly_esic: r.otBasis === "hourly" ? Number(r.otHourlyEsic) || 0 : null,
    invoice_ed_rate_formula: r.invoiceEdRateFormula?.trim() || null,
    invoice_day_rate_formula: r.invoiceDayRateFormula?.trim() || null,
    invoice_ed_per_hour: r.invoiceEdPerHour === true,
    invoice_ed_label: r.invoiceEdLabel?.trim() || null,
    // Never wipe a salary structure a screen did not load (undefined). A deliberate "none" is
    // saved as {} — the database ignores a NULL over an existing structure (stale screens).
    ...(r.salaryStructure === undefined ? {} : { salary_structure: salaryLinesToJson(r.salaryStructure) ?? {} }),
    ...(r.experienceBand === undefined ? {} : {
      experience_band: r.experienceBand || null,
      experience_pair_designation_id: r.experienceBand ? r.experiencePairDesignationId || null : null,
    }),
  };
}

export function mapContractResourceRow(r: Record<string, unknown>): ContractResource {
  return ({
        id: String(r.id),
        designationId: r.designation_id ? String(r.designation_id) : "",
        roleKey: r.role_key ? String(r.role_key) : null,
        serviceTypeId: r.service_type_id ? String(r.service_type_id) : "",
        quantity: roleQuantity(r.quantity),
        shiftHours: normShift(Number(Number(r.shift_hours ?? 8))),
        components: Array.isArray(r.components)
          ? (r.components as ResourceComponent[])
          : [],
        payrollDayBaseId: r.payroll_day_base_id ? String(r.payroll_day_base_id) : null,
        billingDayBaseId: r.billing_day_base_id ? String(r.billing_day_base_id) : null,
        invoicePresentCap: r.invoice_present_cap === true,
        billingWoPaid: "billing_wo_paid" in r ? r.billing_wo_paid === true : undefined,
        salaryWoPaid: "salary_wo_paid" in r ? r.salary_wo_paid === true : undefined,
        benefits: normalizeFormulaLineBases<BenefitItem>(r.benefits),
        deductions: normalizeFormulaLineBases<BenefitItem>(r.deductions),
        employerContributions: normalizeFormulaLineBases<BenefitItem>(r.employer_contributions),
        roundOffFinal: r.round_off_final === true,
        roundOffTotals: (r.round_off_totals ?? {}) as Record<string, boolean>,
        otMultiplier: Number(r.ot_multiplier ?? 1) || 1,
        otFormula: (r as { ot_formula?: string | null }).ot_formula ?? "",
        otEsi: normalizeOtEsi((r as { ot_esi?: unknown }).ot_esi),
        otHourlyRate: (r as { ot_hourly_rate?: number | null }).ot_hourly_rate == null ? null : Number((r as { ot_hourly_rate?: number | null }).ot_hourly_rate),
        otHourlyEsic: (r as { ot_hourly_esic?: number | null }).ot_hourly_esic == null ? null : Number((r as { ot_hourly_esic?: number | null }).ot_hourly_esic),
        otBasis: ((r as { ot_basis?: string }).ot_basis ?? "components") as "components" | "gross" | "earned_gross" | "formula" | "hourly",
        invoiceEdRateFormula: (r as { invoice_ed_rate_formula?: string | null }).invoice_ed_rate_formula ?? null,
        invoiceDayRateFormula: (r as { invoice_day_rate_formula?: string | null }).invoice_day_rate_formula ?? null,
        invoiceEdPerHour: (r as { invoice_ed_per_hour?: boolean | null }).invoice_ed_per_hour === true,
        invoiceEdLabel: (r as { invoice_ed_label?: string | null }).invoice_ed_label ?? null,
        // undefined = this read did not load the column: saving then leaves it untouched.
        salaryStructure: "salary_structure" in r ? salaryLinesFromJson(r as Record<string, unknown>) : undefined,
        experienceBand: "experience_band" in r
          ? (r.experience_band === "regular" || r.experience_band === "increment" ? r.experience_band : null)
          : undefined,
        experiencePairDesignationId: r.experience_pair_designation_id ? String(r.experience_pair_designation_id) : null,
      });
}

export const ESI_CONTRACT_NOTE = "Calculated in payroll from earned gross minus washing/conveyance";
const ESI_COMPONENT_RE = /\b(?:e[er]\s*)?e?si(c)?\b/i;

function isEsiItem(item: { name?: unknown } | null | undefined): boolean {
  return ESI_COMPONENT_RE.test(String(item?.name ?? ""));
}

export function hasConfiguredFormula(item: { formulaExpression?: string | null }): boolean {
  return !!item.formulaExpression?.trim();
}

// ---- Canonical statutory masters -----------------------------------------
// EPF must be computed on (Gross − HRA) with the ₹15,000 wage ceiling, i.e.
// ₹1,800 employee / ₹1,950 employer once the base crosses the ceiling, and
// ESIC on (earned gross − washing − conveyance). Contract rows that still
// point at an uncapped EPF master, or at an ESI master with no formula, are
// re-linked to these canonical masters so every contract uses the correct
// statutory formula without manual re-selection.
const EPF_COMPONENT_RE = /(epf|provident\s*fund|\bpf\b)/i;

function isEpfItem(item: { name?: unknown } | null | undefined): boolean {
  return EPF_COMPONENT_RE.test(String(item?.name ?? ""));
}

const CANONICAL_STATUTORY_CODES = {
  employee: { epf: "EPFEMPLOYEECONTRIBUTIONGROSSHRA", esi: "ESIEMPLOYEECONTRIBUTIONGROSS" },
  employer: { epf: "EPFEMPLOYERCONTRIBUTIONGROSSHRA", esi: "ESIEMPLOYERCONTRIBUTIONNET" },
} as const;

function isEmployerStatutoryRow(item: { name?: unknown }): boolean {
  return /^\s*er\b|employer/i.test(String(item?.name ?? ""));
}

/**
 * Returns the canonical statutory master a row should use, or undefined when
 * the row is already correctly configured (capped EPF, or ESI with a formula).
 */
function canonicalStatutoryMaster(
  item: { name?: unknown; calcType?: string | null; capAmount?: number | null; formulaExpression?: string | null },
  masters: CostComponentOption[],
): CostComponentOption | undefined {
  // Exact source-card amounts are intentionally fixed. Keep their master link
  // for auditability without replacing the saved amount with a generic rule.
  if (item.calcType === "fixed" && !hasConfiguredFormula(item)) return undefined;
  const party = isEmployerStatutoryRow(item) ? "employer" : "employee";
  const byCode = (code: string) => masters.find((m) => (m.code ?? "").toUpperCase() === code);
  if (isEpfItem(item)) {
    const capped = Number(item.capAmount) > 0;
    if (capped || hasConfiguredFormula(item)) return undefined;
    return byCode(CANONICAL_STATUTORY_CODES[party].epf);
  }
  if (isEsiItem(item) && !hasConfiguredFormula(item)) {
    return byCode(CANONICAL_STATUTORY_CODES[party].esi);
  }
  return undefined;
}


// ESI rows fall back to the statutory calc only when no custom formula is set
// in Cost Component Manager. When a formula IS configured the row uses its own
// evaluated amount instead of the statutory 0.75% / 3.25% override.
// Statutory ESI = a percentage ESI line without its own formula. A line with no calculation
// type (e.g. "ESIC / Medical Insurance" ₹2,000 flat) is a saved amount, never recomputed.
export function isStatutoryEsi(item: { name?: unknown; calcType?: string | null; formulaExpression?: string | null } | null | undefined): boolean {
  return isEsiItem(item) && item?.calcType === "percentage" && !hasConfiguredFormula(item ?? {});
}

export type EditorTotalsInput = {
  components: ResourceComponent[];
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
};

/**
 * Totals of one contract role as the rate editor shows them. Billing totals come from
 * `contractBillingTotals` after `refreshBillingAddOns` — the very calculation the resource
 * list and invoices use — so the figure inside a role always equals the figure outside.
 * Only statutory ESI lines (percentage, no formula) are filled with the live ESI amount,
 * and Save stores that same amount (`resolveStatutoryEsiLines`).
 */
export function contractEditorTotals(r: EditorTotalsInput, opts: { liveEsi?: boolean } = {}) {
  const resolved = resolveStatutoryEsiLines(r, opts.liveEsi === true);
  const refreshed = refreshBillingAddOns({
    components: resolved.components,
    benefits: resolved.benefits,
    deductions: resolved.deductions,
    employerContributions: resolved.employerContributions,
  });
  const totals = contractBillingTotals({
    components: refreshed.components,
    benefits: refreshed.benefits,
    employerContributions: refreshed.employerContributions,
    roundOffFinal: r.roundOffFinal === true,
    roundOffTotals: r.roundOffTotals ?? {},
  });
  const roundTotals = r.roundOffTotals ?? {};
  const rt = (k: string, v: number) => (roundTotals[k] ? Math.round(v) : v);
  const deductions = rt("deductions", resolved.deductions.reduce((s, b) => s + (Number(b.amount) || 0), 0));
  const net = rt("net", totals.gross - deductions);
  const addOns = [...refreshed.benefits, ...refreshed.employerContributions];
  return {
    ...totals,
    deductions,
    net,
    esiEmployeeAmount: resolved.esiEmployeeAmount,
    esiEmployerAmount: resolved.esiEmployerAmount,
    /** Add-on lines with the amounts billing uses (same order as saved). */
    relieverLines: addOns.filter(isRelieverLine) as BenefitItem[],
    mgmtFeeLines: addOns.filter(isMgmtFeeLine) as BenefitItem[],
  };
}

/**
 * Salary (payroll) column of the rate grid. Each line's salary rule (`salary-structure`)
 * is applied and the role is settled with the editor's own steps; "same as billing"
 * lines show the billing figure plus whatever another line's rule changed in their base
 * (settled salary − settled billing), so a role with no salary rule shows the billing
 * figures to the paisa. Billing add-ons (reliever, management fee) are billing only.
 */
/** A role's salary structure (payroll only), in editor shape. */
export type SalaryLines = {
  components: ResourceComponent[];
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  /** The guard's own OT rate; absent = same as the role's OT setting. */
  ot?: SalaryOt | null;
};

/** The four line lists of a salary structure. */
export type SalarySection = "components" | "benefits" | "deductions" | "employerContributions";

export function salaryLinesFromJson(row: Record<string, unknown> | null | undefined): SalaryLines | null {
  return salaryLinesFromJsonOf<ResourceComponent, BenefitItem>(row);
}

export function cloneSalaryLines(s: SalaryLines): SalaryLines {
  return {
    components: s.components.map((c) => ({ ...c, amount: Number(c.amount) || 0 })),
    benefits: s.benefits.map(cloneBenefitItem),
    deductions: s.deductions.map(cloneBenefitItem),
    employerContributions: s.employerContributions.map(cloneBenefitItem),
    ...(s.ot ? { ot: { ...s.ot } } : {}),
  };
}

export type SalarySettled = {
  lines: SalaryLines;
  gross: number;
  /** Quarterly / half-yearly / yearly earnings — not in the monthly gross, paid at cycle end. */
  periodic: number;
  deductions: number;
  net: number;
  employer: number;
  /** Monthly cost of the salary: gross + periodic + employer contributions. */
  cost: number;
  /** Reliever charges + management fee kept in the salary structure (same as billing). */
  addOns: number;
};

/**
 * The salary structure worked out the way payroll pays it: earnings settle on their own
 * formulas; deductions and contributions are worked out on the MONTHLY earnings only
 * (periodic lines are paid later and carry no PF/ESIC/PT); statutory ESI is live.
 */
export function settleSalaryLines(s: SalaryLines, allowanceTypes: AllowanceType[]): SalarySettled {
  const amt = (x: { amount?: unknown }) => Number(x.amount) || 0;
  let comps = s.components;
  for (let i = 0; i < 10; i++) {
    const next = settleStepComponents(comps, allowanceTypes);
    const stable = next.every((c, k) => Math.abs(amt(c) - amt(comps[k])) < 0.005);
    comps = next;
    if (stable) break;
  }
  const bens = settleStepBenefits(s.benefits, comps, allowanceTypes);
  const monthly = <L extends { payout?: unknown }>(l: L) => payoutOf(l) === "monthly";
  const mComps = comps.filter(monthly);
  const mBens = bens.filter(monthly);
  const deds = settleStepDeductions(s.deductions, mComps, mBens, allowanceTypes);
  const emp = settleStepEmployer(s.employerContributions.filter((b) => !isBillingAddOn(b)), mComps, mBens, allowanceTypes);
  const esiRaw = resolveStatutoryEsiLines({ components: mComps, benefits: mBens, deductions: deds, employerContributions: emp }, true);
  // Payroll's own ESIC limit (esiCeilingDecision): above it every ESI line is 0 on the
  // salary side, formula lines included — the screen must show what the payslip pays.
  const monthlyGross = mComps.reduce((x, c) => x + amt(c), 0);
  const esiLimit = esiCeilingDecision({
    deductions: esiRaw.deductions as never,
    employerContributions: esiRaw.employerContributions as never,
    rateComponents: mComps as never,
    earnedComponents: mComps as never,
    earnedGrossExcludingEd: monthlyGross,
    savedContractOnly: true,
  });
  const esiZeroed = esiLimit.hasSavedCeiling && esiLimit.above;
  const esi = esiZeroed
    ? { ...esiRaw, deductions: zeroEsiAboveCeiling(esiRaw.deductions as never) as typeof esiRaw.deductions, employerContributions: zeroEsiAboveCeiling(esiRaw.employerContributions as never) as typeof esiRaw.employerContributions }
    : esiRaw;
  const t = contractEditorTotals(
    { components: mComps, benefits: mBens, deductions: esi.deductions, employerContributions: esi.employerContributions, roundOffTotals: {} },
    { liveEsi: !esiZeroed },
  );
  const periodic = Math.round([...comps, ...bens].filter((l) => !monthly(l)).reduce((x, l) => x + amt(l), 0) * 100) / 100;
  // Reliever / management fee stay in the salary structure exactly as in billing (worked
  // out on the salary's own Total CTC) and keep their place in the list.
  const addOnsIn = s.employerContributions.filter((b) => isBillingAddOn(b));
  const refreshed = (refreshBillingAddOns({
    components: mComps as never,
    benefits: mBens as never,
    employerContributions: [...esi.employerContributions, ...addOnsIn] as never,
  }).employerContributions ?? []) as unknown as BenefitItem[];
  const settledAddOns = refreshed.slice(esi.employerContributions.length);
  let ai = 0;
  let ei = 0;
  const empOrdered = s.employerContributions.map((b) => (isBillingAddOn(b) ? settledAddOns[ai++] ?? b : esi.employerContributions[ei++] ?? b));
  for (; ei < esi.employerContributions.length; ei++) empOrdered.push(esi.employerContributions[ei]);
  const addOnTotal = Math.round(settledAddOns.reduce((x, l) => x + amt(l), 0) * 100) / 100;
  return {
    addOns: addOnTotal,
    lines: { components: comps, benefits: bens, deductions: esi.deductions, employerContributions: empOrdered, ...(s.ot ? { ot: s.ot } : {}) },
    gross: t.gross,
    periodic,
    deductions: t.deductions,
    net: t.net,
    employer: t.employer,
    cost: Math.round((t.gross + periodic + t.employer) * 100) / 100,
  };
}

/** A fresh salary structure from the billing lines the user picked (copies — no link back). */
/** "section|pay-item name" keys of every billing line (matches the Salary tick's name rule). */
/** Stable fingerprint of one structure line (key order and numeric amounts normalised). */
export function lineFingerprint(l: unknown): string {
  const o = (l ?? {}) as Record<string, unknown>;
  return JSON.stringify(Object.keys(o).sort().reduce<Record<string, unknown>>((acc, k) => {
    acc[k] = k === "amount" ? Number(o[k]) || 0 : o[k];
    return acc;
  }, {}));
}
export const payKey = (l: { name?: string }) => standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Links of a SAVED salary structure: every salary line still identical to its billing line
 * (same formula, amount, rounding…; the payout cycle ignored) follows billing while the role
 * is edited, like a spreadsheet — change billing Basic and the matching salary Basic moves too.
 * A line changed in salary has its own value and is never linked.
 */
export function linkIdenticalSalaryLines(salary: SalaryLines | null, billing: SalaryLines): Map<string, string> {
  const m = new Map<string, string>();
  if (!salary) return m;
  // With its own OT the salary also has its own OT ticks: they never break the link of the amount.
  const noPayout = (l: unknown) => { const { payout: _p, ...rest } = (l ?? {}) as Record<string, unknown>; if (salary.ot) delete rest.includeInOt; return lineFingerprint(rest); };
  const copies = salaryLinesFromBilling(billing, () => true);
  for (const sec of ["components", "benefits", "deductions", "employerContributions"] as const) {
    const fresh = copies[sec] as { name?: string }[];
    for (const l of salary[sec] as { name?: string }[]) {
      const b = fresh.find((x) => payKey(x) === payKey(l));
      if (b && noPayout(b) === noPayout(l)) m.set(`${sec}|${payKey(l)}`, lineFingerprint(l));
    }
  }
  return m;
}

/**
 * The Extra Duty ticks are one choice for the role: the guards' overtime (salary) follows the same tick as the bill
 * (owner 28-Dec, CLI2098). A salary line under another name keeps its own tick; `skip` = linked lines, which follow by themselves.
 */
export function withOtTicks(salary: SalaryLines | null, names: (string | undefined)[], on: boolean, skip: (l: ResourceComponent) => boolean = () => false): SalaryLines | null {
  if (!salary || salary.ot) return salary; // salary has its own OT: the bill's ticks stay with the bill
  const keys = new Set(names.map((name) => payKey({ name })));
  let changed = false;
  const components = salary.components.map((c) => {
    if (!keys.has(payKey(c)) || (c.includeInOt !== false) === on || skip(c)) return c;
    changed = true;
    return { ...c, includeInOt: on };
  });
  return changed ? { ...salary, components } : salary;
}

export function salaryLinesFromBilling(
  billing: SalaryLines,
  pick: (section: SalarySection, line: ResourceComponent | BenefitItem) => boolean,
): SalaryLines {
  // The management fee (an add-on) is margin, never a salary cost (owner 15-Dec) — it is never copied into salary.
  // Reliever charges are copied: they are a real cost (paid to the relievers).
  const keep = (l: { name?: unknown }) => !isMgmtFeeLine(l);
  return cloneSalaryLines({
    components: billing.components.filter((c) => pick("components", c)),
    benefits: billing.benefits.filter((b) => keep(b) && pick("benefits", b)),
    deductions: billing.deductions.filter((b) => pick("deductions", b)),
    employerContributions: billing.employerContributions.filter((b) => keep(b) && pick("employerContributions", b)),
  });
}

/** Statutory ESI (percentage line without a formula) filled with the live ESI amount. */
export function resolveStatutoryEsiLines<T extends EditorTotalsInput>(r: T, liveEsi = true) {
  const components = r.components ?? [];
  const benefits = r.benefits ?? [];
  const deductions = r.deductions ?? [];
  const employerContributions = r.employerContributions ?? [];
  const sumOf = (lines: { amount?: unknown }[]) => lines.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const washing = sumOf(components.filter((c) => /\bwashing\b/i.test(c.name)));
  const conveyance = sumOf(components.filter((c) => /\bconveyance\b|\bconv\.?\b/i.test(c.name)));
  // Payroll's statutory ESI base: earned wage components (no benefits) − washing − conveyance.
  const esiBase = Math.max(0, sumOf(components) - washing - conveyance);
  const esiEmpItem = deductions.find(isEsiItem);
  const esiErItem = employerContributions.find(isEsiItem);
  const esiEmpPct = esiEmpItem && Number(esiEmpItem.percentage) > 0 ? Number(esiEmpItem.percentage) : 0.75;
  const esiErPct = esiErItem && Number(esiErItem.percentage) > 0 ? Number(esiErItem.percentage) : 3.25;
  const esiCap =
    (esiEmpItem && Number(esiEmpItem.capAmount) > 0 && Number(esiEmpItem.capAmount)) ||
    (esiErItem && Number(esiErItem.capAmount) > 0 && Number(esiErItem.capAmount)) ||
    21000;
  const esiEligible = esiBase > 0 && esiBase <= esiCap;
  // A role that has only been opened shows its saved statutory ESI (what the list, view and
  // invoice use). The live amount is filled in only once the user has changed a line.
  const savedEsi = (list: BenefitItem[]) => Number(list.find((b) => isStatutoryEsi(b))?.amount) || 0;
  const esiEmployeeAmount = !liveEsi ? savedEsi(deductions) : esiEligible ? Math.ceil(esiBase * (esiEmpPct / 100)) : 0;
  const esiEmployerAmount = !liveEsi ? savedEsi(employerContributions) : esiEligible ? Math.ceil(esiBase * (esiErPct / 100)) : 0;
  const fill = (list: BenefitItem[], amount: number) =>
    list.map((b) => (isStatutoryEsi(b) && Number(b.amount) !== amount ? { ...b, amount } : b));
  return {
    ...r,
    components,
    benefits,
    deductions: fill(deductions, esiEmployeeAmount),
    employerContributions: fill(employerContributions, esiEmployerAmount),
    esiEmployeeAmount,
    esiEmployerAmount,
  };
}

/** Editor-normalised copy of a saved role (one reliever + one management fee). */
export function normalizeResourceForEditor<T extends EditorTotalsInput>(r: T): T {
  const clone = (x: BenefitItem) => cloneBenefitItem(x);
  const n = normalizeBillingAddOns((r.benefits ?? []).map(clone), (r.employerContributions ?? []).map(clone));
  return { ...r, components: (r.components ?? []).map((c) => ({ ...c, amount: Number(c.amount) || 0 })), deductions: (r.deductions ?? []).map(clone), benefits: n.benefits, employerContributions: n.employerContributions };
}

function addFormulaAliases(ctx: FormulaContext, amount: number, labels: Array<string | null | undefined>) {
  const keys = new Set<string>();
  const compact = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string[]> = {
    splallow: ["spl_allow", "specialallowance", "special_allowance"],
    splallowance: ["spl_allowance", "specialallowance", "special_allowance"],
    specialallowance: ["special_allowance", "splallow", "spl_allow", "splallowance", "spl_allowance"],
    convallow: ["conv_allow", "conveyanceallowance", "conveyance_allowance"],
    conveyanceallowance: ["conveyance_allowance", "convallow", "conv_allow"],
    wa: ["washingallowance", "washing_allowance"],
    washingallowance: ["washing_allowance", "wa"],
    hra: ["houserentallowance", "house_rent_allowance"],
    houserentallowance: ["house_rent_allowance", "hra"],
    // Statutory PF bases are written as gross - hra - wa - bonus - lww, so the
    // long printed names must also feed the short formula variables.
    bonusexgratia: ["bonus", "exgratia", "bonus_exgratia"],
    exgratia: ["bonus", "exgratia"],
    bonus: ["bonus"],
    leavewithwages: ["lww", "leave_with_wages"],
    lww: ["leavewithwages", "leave_with_wages"],
    paidholiday: ["ph", "paid_holiday"],
    paidholidays: ["ph", "paid_holiday"],
    basicda: ["basic"],
  };
  for (const label of labels) {
    const raw = String(label ?? "").trim();
    if (!raw) continue;
    keys.add(slugifyVar(raw));
    keys.add(compact(raw));
    const canonical = raw
      .replace(/[\s\-_]*[\(\[]?\s*\d+(?:\.\d+)?\s*%\s*[\)\]]?\s*$/gi, "")
      .replace(/[\s\-_]+\d+(?:\.\d+)?\s*$/g, "")
      .trim();
    if (canonical) {
      keys.add(slugifyVar(canonical));
      keys.add(compact(canonical));
      for (const alias of aliases[compact(canonical)] ?? []) keys.add(alias);
    }
    // Source-card rows often carry extra qualifiers the statutory formulas
    // must still resolve, e.g. "HRA 40% (Basic+DA) Exact" → "hra". Strip any
    // parenthetical base, a trailing "Exact" marker and inline percentages,
    // then re-run the alias map so PF bases like Gross − HRA − Bonus see the
    // real amounts instead of ₹0.
    const stripped = raw
      .replace(/[\(\[][^\)\]]*[\)\]]/g, " ")
      .replace(/\bexact\b/gi, " ")
      .replace(/\d+(?:\.\d+)?\s*%/g, " ")
      .replace(/[\s\-_]+/g, " ")
      .trim();
    if (stripped && compact(stripped) !== compact(canonical)) {
      keys.add(slugifyVar(stripped));
      keys.add(compact(stripped));
      for (const alias of aliases[compact(stripped)] ?? []) keys.add(alias);
    }
  }
  for (const key of keys) {
    if (!key) continue;
    ctx[key] = Math.round(((ctx[key] ?? 0) + amount) * 100) / 100;
  }
}

function allowanceLabelKey(label: string | null | undefined): string {
  return String(label ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function findAllowanceForResourceComponent(
  component: Pick<ResourceComponent, "allowanceId" | "name">,
  allowanceTypes: AllowanceType[],
): AllowanceType | undefined {
  const byId = allowanceTypes.find((a) => a.id === component.allowanceId);
  if (byId) return byId;

  const componentKey = allowanceLabelKey(component.name);
  if (!componentKey) return undefined;
  const exact = allowanceTypes.find((a) =>
    [a.name, a.displayName, a.shortName].some((label) => allowanceLabelKey(label) === componentKey),
  );
  if (exact) return exact;

  const stripSuffix = (label: string) =>
    allowanceLabelKey(
      label
        .replace(/[\s\-_]*[\(\[]?\s*\d+(?:\.\d+)?\s*%\s*[\)\]]?\s*$/gi, "")
        .replace(/[\s\-_]+\d+(?:\.\d+)?\s*$/g, ""),
    );
  const canonicalKey = stripSuffix(component.name);
  if (!canonicalKey) return undefined;
  const candidates = allowanceTypes.filter((a) =>
    [a.name, a.displayName, a.shortName].some((label) => stripSuffix(label) === canonicalKey),
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

function syncResourceComponentMasterFields(
  component: ResourceComponent,
  allowanceTypes: AllowanceType[],
): ResourceComponent {
  const at = findAllowanceForResourceComponent(component, allowanceTypes);
  if (!at) return { ...component };
  // Imported source-card rows can retain a master ID for traceability while
  // deliberately locking the exact printed amount. Do not put the generic
  // master formula back onto those rows when the contract editor opens.
  if (component.calcType === "fixed" && !hasConfiguredFormula(component)) {
    return { ...component };
  }
  return {
    ...component,
    allowanceId: at.id,
    // Keep the saved line name: other lines' formulas, payroll and invoices refer to pay
    // lines by it (e.g. a reliever on `paid_holiday`). Renaming to the master's short name
    // on open changed those formulas — CLI2949 reliever read Paid Holiday as ₹0.
    name: component.name?.trim() ? component.name : at.shortName || at.displayName || at.name,
    // Per-resource OT selection — keep the resource's own choice.
    includeInOt: component.includeInOt !== false,

    // A line keeps the formula it was saved with; a master edit reaches contracts only through the dated apply.
    ...(hasConfiguredFormula(component)
      ? {}
      : { formulaMode: at.formulaMode ?? null, formulaExpression: at.formulaExpression ?? null, formulaVersion: at.formulaVersion ?? null }),
  };
}

/**
 * Reliever charges and the management fee are billing add-ons, never wage or
 * CTC lines. They sit *after* Total CTC: CTC + reliever = Billing Rate,
 * + management fee = Final Billing Rate.
 */
/**
 * True when a formula uses Total CTC (`ctc`, `total_ctc`, `totalctc`).
 * `\bctc\b` alone misses `total_ctc` because `_` is a word character, which
 * made CTC-based lines (e.g. reliever = total_ctc / 6) evaluate before the
 * employer lines existed, so Total CTC collapsed to Gross.
 */
export function formulaReferencesCtc(expr: string | null | undefined): boolean {
  return formulaReferencesBillingBase(expr);
}
export const CUSTOM_MANAGEMENT_FEE_ID = "__custom_management_fee__";

function normalizeBillingAddOns(
  benefits: BenefitItem[],
  employerContributions: BenefitItem[],
): { benefits: BenefitItem[]; employerContributions: BenefitItem[] } {
  const all = [...employerContributions, ...benefits.filter(isBillingAddOn)];
  const relievers = all.filter(isRelieverLine);
  const managementFees = all.filter(isMgmtFeeLine);
  const referencesCtc = (item: BenefitItem) =>
    formulaReferencesCtc(item.formulaExpression) ||
    normalizeBaseComponents(item.baseComponents).some((base) => /^(total\s+)?ctc$/i.test(base.label.trim()));
  const reliever = [...relievers].sort(
    (a, b) => Number(referencesCtc(b)) - Number(referencesCtc(a)),
  )[0];
  const managementFee = [...managementFees].sort((a, b) => {
    const customDifference =
      Number(b.costComponentId === CUSTOM_MANAGEMENT_FEE_ID) -
      Number(a.costComponentId === CUSTOM_MANAGEMENT_FEE_ID);
    if (customDifference) return customDifference;
    return (Number(b.amount) || 0) - (Number(a.amount) || 0);
  })[0];
  // Legacy contracts could hold the same billing add-on in both benefits and
  // employer contributions. Keep exactly one canonical row of each type.
  // If duplicate management rows include a real entered amount while formula
  // rows are zero, preserve that value as a custom fixed fee.
  const canonicalManagementFee =
    managementFees.length > 1 && managementFee && Number(managementFee.amount) > 0
      ? {
          ...managementFee,
          costComponentId: CUSTOM_MANAGEMENT_FEE_ID,
          name: "Custom Management Fee",
          calcType: "fixed" as const,
          percentage: 0,
          baseComponents: [],
          capAmount: null,
          capFlatAmount: null,
          formulaMode: null,
          formulaExpression: null,
        }
      : managementFee;
  // Only true duplicates (same master or same name as the kept line) are dropped. A distinct
  // line that billing also counts as a reliever — e.g. "Increment Hike 8% (on Sub Total B +
  // Reliever)" — stays, or opening and saving the role would delete billed money.
  const sameLine = (a: BenefitItem, b: BenefitItem) =>
    (!!a.costComponentId && a.costComponentId === b.costComponentId) ||
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  const extraRelievers: BenefitItem[] = [];
  for (const line of relievers) {
    if (line === reliever) continue;
    if (reliever && sameLine(line, reliever)) continue;
    if (extraRelievers.some((kept) => sameLine(kept, line))) continue;
    extraRelievers.push(line);
  }
  return {
    benefits: benefits.filter((item) => !isBillingAddOn(item)),
    employerContributions: [
      ...employerContributions.filter((item) => !isBillingAddOn(item)),
      ...(reliever ? [reliever] : []),
      ...extraRelievers,
      ...(canonicalManagementFee ? [canonicalManagementFee] : []),
    ],
  };
}

/* ---------------- Readable formula descriptions ---------------- */

const FORMULA_VAR_LABELS: Record<string, string> = {
  earned_gross: "Earned Gross",
  earnedgross: "Earned Gross",
  earned_wages: "Earned Gross",
  gross: "Gross",
  basic: "Basic",
  da: "DA",
  hra: "HRA",
  ctc: "Total CTC",
  total_ctc: "Total CTC",
  wa: "WA",
  conv_allow: "Conv Allow",
  conveyance: "Conveyance",
  fixed_amount: "Fixed Amount",
  payable_days: "Payable Days",
  working_days: "Working Days",
  days_in_month: "Days in Month",
  other_allowance: "Other Allowance",
  management_fee: "Management Fee",
};

/** Small grey hint after a line in the salary preview: the formula in words, or "@ 12% of Basic + DA". Never "of —". */
export function previewLineHint(b: BenefitItem): string {
  if (hasConfiguredFormula(b)) return humanizeFormulaExpression(String(b.formulaExpression ?? ""));
  if (b.calcType !== "percentage") return "";
  const bases = (b.baseComponents ?? []).map((x, i) => (i === 0 ? x.label : `${x.operator} ${x.label}`)).join(" ");
  const cap = b.capAmount ? ` (cap ₹${b.capAmount.toLocaleString("en-IN")})` : "";
  return bases ? `@ ${b.percentage}% of ${bases}${cap}` : `@ ${b.percentage}%${cap}`;
}

/** Turn a raw math expression into something a human can read. */
export function humanizeFormulaExpression(raw: string): string {
  const expr = String(raw ?? "").trim();
  if (!expr) return "";
  const pretty = (s: string) =>
    s
      .replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (t) => {
        const key = t.toLowerCase();
        if (["min", "max", "round", "floor", "ceil"].includes(key)) return key;
        return (
          FORMULA_VAR_LABELS[key] ??
          key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
        );
      })
      .replace(/\s+/g, " ")
      .trim();

  // "X * 0.75 / 100" reads much better as "0.75% of X".
  const pct = expr.match(/^\s*\(?(.+?)\)?\s*\*\s*([\d.]+)\s*\/\s*100\s*$/);
  if (pct) {
    const base = pretty(pct[1]).replace(/^\((.*)\)$/, "$1");
    return `${Number(pct[2])}% of ${base}`;
  }
  const div = expr.match(/^\s*\(?(.+?)\)?\s*\/\s*([\d.]+)\s*$/);
  if (div && !/[+\-*/]/.test(div[1])) return `${pretty(div[1])} ÷ ${Number(div[2])}`;
  return pretty(expr);
}

/**
 * Best available human description for a component row: the description kept
 * on the Cost Component / Allowance master wins, then a readable rendering of
 * the configured formula, then the percentage/base summary. Raw formula JSON
 * is never shown.
 */
export function describeComponentFormula(
  b: {
    name?: string;
    calcType?: "percentage" | "fixed";
    percentage?: number;
    baseComponents?: { label: string; operator: "+" | "-" }[];
    capAmount?: number | null;
    formulaMode?: string | null;
    formulaExpression?: string | null;
  },
  masterDescription?: string | null,
): string {
  const desc = String(masterDescription ?? "").trim();
  if (desc) return desc;
  const cfg = parseFormulaConfig(b.formulaMode ?? null, b.formulaExpression ?? null);
  if (cfg) {
    try {
      const expr = cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression;
      const readable = humanizeFormulaExpression(expr ?? "");
      if (readable) return readable;
    } catch {
      /* fall through to the percentage summary */
    }
  }
  if (b.calcType === "percentage" && Number(b.percentage) > 0) {
    const base = normalizeBaseComponents(b.baseComponents)
      .map((x, i) => (i === 0 ? x.label : `${x.operator} ${x.label}`))
      .join(" ");
    return `${b.percentage}%${base ? ` of ${base}` : ""}${
      b.capAmount ? ` (cap ₹${Number(b.capAmount).toLocaleString("en-IN")})` : ""
    }`;
  }
  return "";
}


/** Compute benefit amount from a percentage component using the resource's wage components. */
type BenefitAmountInput = Pick<BenefitItem, "calcType" | "percentage" | "baseComponents" | "capAmount" | "capFlatAmount" | "amount"> & {
  formulaMode?: string | null;
  formulaExpression?: string | null;
  name?: string;
  roundOff?: boolean;
};

export function computeBenefitAmount(
  benefit: BenefitAmountInput,
  wageComponents: ResourceComponent[],
  benefitItems: BenefitItem[] = [],
  allowanceTypes: AllowanceType[] = [],
  employerItems: BenefitItem[] = [],
): number {
  const amt = computeBenefitAmountExact(benefit, wageComponents, benefitItems, allowanceTypes, employerItems);
  return benefit.roundOff ? Math.round(amt) : amt;
}

function computeBenefitAmountExact(
  benefit: BenefitAmountInput,
  wageComponents: ResourceComponent[],
  benefitItems: BenefitItem[] = [],
  allowanceTypes: AllowanceType[] = [],
  employerItems: BenefitItem[] = [],
): number {
  // Formula-first: if the master record (allowance / cost component) has a
  // formula expression configured, evaluate it against a slugified context
  // built from the current wage components.
  const cfg = hasConfiguredFormula(benefit)
    ? parseFormulaConfig(benefit.formulaMode ?? null, benefit.formulaExpression ?? null)
    : null;
  if (cfg && !(cfg.mode === "advanced" && !cfg.expression?.trim())) {
    const componentsTotal = wageComponents.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    // Billing add-ons (reliever charges, management fee) sit above Total CTC and
    // must never inflate gross or CTC bases.
    const benefitsTotal = benefitItems
      .filter((b) => !isBillingAddOn(b))
      .reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const employerTotal = employerItems
      .filter((b) => !isBillingAddOn(b))
      .reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const relieverTotal = employerItems
      .filter(isRelieverLine)
      .reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const totalCtc = componentsTotal + benefitsTotal + employerTotal;
    const ctx: FormulaContext = {
      basic: 0,
      da: 0,
      // `gross` means what payroll means: the wage components only (payroll-calc
      // `baseFormulaCtx.gross`). Benefits such as Uniform Allowance are not in it —
      // a formula that needs them names them. Billing add-ons keep the wider gross
      // that `liveAddOnAmount` (list and invoice) uses.
      gross: isBillingAddOn(benefit as never) ? componentsTotal + benefitsTotal : componentsTotal,
      earned_gross: componentsTotal,
      earnedgross: componentsTotal,
      earned_wages: componentsTotal,
      earnedwages: componentsTotal,
      ctc: totalCtc,
      total_ctc: totalCtc,
      billing_rate: totalCtc + relieverTotal,
      billingrate: totalCtc + relieverTotal,
      reliever_charges: relieverTotal,
      reliever: relieverTotal,
      fixed_amount: Number(benefit.amount) || 0,
      days_in_month: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate(),
      working_days: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate(),
    };
    for (const c of wageComponents) {
      const amt = Number(c.amount) || 0;
      const at = allowanceTypes.find((a) => a.id === c.allowanceId);
      addFormulaAliases(ctx, amt, [c.name, at?.name, at?.displayName, at?.shortName]);
    }
    for (const b of benefitItems) {
      addFormulaAliases(ctx, Number(b.amount) || 0, [b.name]);
    }
    for (const b of employerItems) {
      addFormulaAliases(ctx, Number(b.amount) || 0, [b.name]);
    }
    // The reliever line's own name ("Reliever Charges") also aliases to these
    // keys and the alias helper adds, so restore the single reliever total —
    // otherwise "(total_ctc + reliever_charges) * x" counts the reliever twice.
    // A reliever PLACED in earnings (no reliever add-on) keeps its own amount, as in
    // payroll — e.g. ESIC "(gross - reliever_charges) * 0.0075" (CLI338, 20-Dec).
    if (employerItems.some(isRelieverLine)) {
      ctx.reliever_charges = relieverTotal;
      ctx.reliever = relieverTotal;
    }
    const r = evaluateFormula(cfg, ctx);
    if (!r.error) return r.amount;
  }
  if (benefit.calcType === "fixed") return Number(benefit.amount) || 0;
  const componentsTotal = wageComponents.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const benefitsTotal = benefitItems
    .filter((b) => !isBillingAddOn(b))
    .reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const employerTotal = employerItems
    .filter((b) => !isBillingAddOn(b))
    .reduce((s, b) => s + (Number(b.amount) || 0), 0);
  if (isEsiItem(benefit as { name?: unknown })) return 0;
  const norm = (s: string) => s.trim().toLowerCase();
  const compactNorm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const grossOf = (label: string): number => {
    const l = norm(label);
    if (l === "gross") {
      // Payroll's percentage base "Gross" is the wage components (benefitAmountFromConfig).
      return isBillingAddOn(benefit as never) ? componentsTotal + benefitsTotal : componentsTotal;
    }
    if (l === "ctc" || l === "total ctc") {
      return componentsTotal + benefitsTotal + employerTotal;
    }
    // Direct match on the wage component's stored name (often the short name)
    let match = wageComponents.find((c) => norm(c.name) === l);
    if (!match) match = wageComponents.find((c) => compactNorm(c.name) === compactNorm(label));
    if (!match) {
      // Source-card rows carry qualifiers like "HRA 40% (Basic+DA) Exact" —
      // strip parentheticals, the Exact marker and inline percentages so a
      // base label of "HRA" still resolves to the real row.
      const strippedKey = (s: string) =>
        compactNorm(
          s
            .replace(/[\(\[][^\)\]]*[\)\]]/g, " ")
            .replace(/\bexact\b/gi, " ")
            .replace(/\d+(?:\.\d+)?\s*%/g, " "),
        );
      const want = strippedKey(label);
      match = wageComponents.find((c) => strippedKey(c.name) === want);
    }
    if (match) return Number(match.amount) || 0;
    // Resolve via allowance type aliases: name / displayName / shortName -> allowanceId
    const at = allowanceTypes.find(
      (a) => norm(a.name) === l || norm(a.displayName) === l || norm(a.shortName) === l,
    );
    if (at) {
      match = wageComponents.find((c) => c.allowanceId === at.id);
      if (match) return Number(match.amount) || 0;
    }
    // Resolve against benefit / employer item names
    const benefitMatch = benefitItems.find((b) => norm(b.name) === l);
    if (benefitMatch) return Number(benefitMatch.amount) || 0;
    const employerMatch = employerItems.find((b) => norm(b.name) === l);
    if (employerMatch) return Number(employerMatch.amount) || 0;
    return 0;
  };
  const base = normalizeBaseComponents(benefit.baseComponents).reduce((sum, b) => {
    const v = grossOf(b.label);
    return b.operator === "-" ? sum - v : sum + v;
  }, 0);
  let amt = (Number(benefit.percentage) || 0) * base / 100;
  if (benefit.capAmount != null && benefit.capAmount > 0 && base > benefit.capAmount) {
    amt =
      benefit.capFlatAmount != null && benefit.capFlatAmount > 0
        ? Number(benefit.capFlatAmount)
        : (Number(benefit.percentage) || 0) * benefit.capAmount / 100;
  }
  return Math.round(amt * 100) / 100;
}


// ---- Editor settle steps ---------------------------------------------------
// Each step is the body of one ResourceEditor effect (pure, so it can be tested).
// They run only after the user changes a line: a role opens with its saved lines.

export function settleStepComponents(prev: ResourceComponent[], allowanceTypes: AllowanceType[]): ResourceComponent[] {
      let changed = false;
      const next = prev.map((c) => {
        // A source-card amount marked fixed is authoritative. The allowance
        // master may use a generic formula that is valid for new contracts but
        // must not recalculate this imported contract line.
        if (c.calcType === "fixed" && !hasConfiguredFormula(c)) return c;
        // A typed amount has no formula left; a contract line that kept its own formula follows it,
        // exactly as payroll works it out (deductions and contributions already do).
        if (c.contractOverride && !hasConfiguredFormula(c)) return c;
        const master = findAllowanceForResourceComponent(c, allowanceTypes);
        if (!master) {
          // A line with its own formula and no master (custom / imported, e.g. HRA = basic * 0.05)
          // follows the lines it names, like a spreadsheet cell — billing and salary alike.
          if (!hasConfiguredFormula(c)) return c;
          const own = computeBenefitAmount({ ...(c as unknown as BenefitItem), percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null }, prev.filter((x) => x !== c), [], allowanceTypes);
          if (Math.abs((Number(c.amount) || 0) - own) < 0.005) return c;
          changed = true;
          return { ...c, amount: own };
        }
        // A line keeps the formula it was saved with. A Control Center edit reaches existing
        // contracts only through "Apply to existing contracts" (a dated rate revision), never
        // because someone happened to edit another line of this role.
        const at: AllowanceType = hasConfiguredFormula(c)
          ? { ...master, formulaMode: c.formulaMode ?? null, formulaExpression: c.formulaExpression ?? null, formulaVersion: c.formulaVersion ?? null }
          : master;
        const hasFormula = hasConfiguredFormula(at);
        if (!hasFormula && at.calcType !== "percentage") return c;
        const others = prev.filter((x) => x !== c);
        const newAmt = computeBenefitAmount(
          {
            calcType: at.calcType,
            percentage: at.percentage,
            baseComponents: at.baseComponents,
            capAmount: at.capAmount,
            capFlatAmount: null,
            amount: 0,
            formulaMode: at.formulaMode ?? null,
            formulaExpression: at.formulaExpression ?? null,
            name: at.shortName || at.displayName || at.name,
            roundOff: c.roundOff,
          },
          others,
          [],
          allowanceTypes,
        );
        const synced = {
          ...c,
          // includeInOt is a per-resource OT choice — never overwritten by the master
          includeInOt: c.includeInOt !== false,
          formulaMode: at.formulaMode ?? null,
          formulaExpression: at.formulaExpression ?? null,
          formulaVersion: at.formulaVersion ?? null,
          amount: newAmt,
        };
        const metaChanged =
          c.allowanceId !== synced.allowanceId ||
          c.name !== synced.name ||
          c.formulaMode !== synced.formulaMode ||
          c.formulaExpression !== synced.formulaExpression ||
          c.formulaVersion !== synced.formulaVersion;
        if (!metaChanged && Math.abs((Number(c.amount) || 0) - newAmt) < 0.005) return c;
        changed = true;
        return synced;
      });
      return changed ? next : prev;
  return changed ? next : prev;
}

export function settleStepBenefits(prev: BenefitItem[], components: ResourceComponent[], allowanceTypes: AllowanceType[]): BenefitItem[] {
  return prev.map((b) =>
    b.calcType === "percentage" || hasConfiguredFormula(b)
      ? { ...b, amount: computeBenefitAmount(b, components, [], allowanceTypes) }
      : b,
  );
}

export function settleStepDeductions(prev: BenefitItem[], components: ResourceComponent[], benefits: BenefitItem[], allowanceTypes: AllowanceType[]): BenefitItem[] {
  return prev.map((b) =>
    b.calcType === "percentage" || hasConfiguredFormula(b)
      ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
      : b,
  );
}

export function settleStepEmployer(prev: BenefitItem[], components: ResourceComponent[], benefits: BenefitItem[], allowanceTypes: AllowanceType[]): BenefitItem[] {
  const hasFormula = (b: BenefitItem) => hasConfiguredFormula(b);
  const refsCtc = (b: BenefitItem) =>
    formulaReferencesCtc(b.formulaExpression) ||
    normalizeBaseComponents(b.baseComponents).some((x) => {
      const l = x.label.trim().toLowerCase();
      return l === "ctc" || l === "total ctc";
    });
  const firstPass = prev.map((b) =>
    (b.calcType === "percentage" || hasFormula(b)) && !refsCtc(b)
      ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
      : b,
  );
  const ctcBase = firstPass.filter((b) => !refsCtc(b) && !isBillingAddOn(b));
  const settled = applyCtcPass(firstPass, ctcBase, (b, base) =>
    computeBenefitAmount(b, components, benefits, allowanceTypes, base),
    (b) => (b.calcType === "percentage" || hasFormula(b)) && refsCtc(b),
  );
  // Reliever / management fee: the very calculation the resource list and invoices use, so an
  // edited role still shows the list's figure (it sees other employer lines such as a fixed
  // "Service Charge to the Agency" — CLI2369 reliever 3816, not 3666).
  const refreshed = refreshBillingAddOns({ components, benefits, employerContributions: settled } as never) as { employerContributions: BenefitItem[] };
  return settled.map((b, i) => (isBillingAddOn(b) ? { ...b, amount: refreshed.employerContributions[i].amount } : b));
}

export function settleStepOverlay(
  costComponents: CostComponentOption[],
  components: ResourceComponent[],
  benefits: BenefitItem[],
  allowanceTypes: AllowanceType[],
): {
  benefits: (prev: BenefitItem[]) => BenefitItem[];
  deductions: (prev: BenefitItem[]) => BenefitItem[];
  employer: (prev: BenefitItem[]) => BenefitItem[];
} {
  const byId = new Map(costComponents.map((c) => [c.id, c]));
  const componentNameKey = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const findMaster = (b: BenefitItem) => {
    // Lines edited on this contract belong to the contract, not the master.
    if (b.contractOverride) return undefined;
    // Do not hydrate source-locked fixed rows from a generic master formula. A saved amount
    // with no calculation type counts as fixed too — e.g. "ESIC / Medical Insurance" ₹2,000
    // (CLI2157), which payroll and invoices pay as is; re-linking it made it ₹335 on any edit.
    if ((b.calcType === "fixed" || !b.calcType) && !hasConfiguredFormula(b)) return undefined;
    // Custom (manually entered) billing add-ons have synthetic ids and must
    // never be re-linked to a master formula.
    if (String(b.costComponentId).startsWith("__")) return undefined;
    const resolved = (() => {
      const byStoredId = byId.get(b.costComponentId);
      if (byStoredId) return byStoredId;
      const key = componentNameKey(b.name);
      if (!key) return undefined;
      const exactName = costComponents.find((c) => componentNameKey(c.name) === key);
      if (exactName) return exactName;
      if (isRelieverLine(b)) {
        return costComponents.find((c) => componentNameKey(c.name) === "relievercharges");
      }
      return undefined;
    })();
    // EPF without the ₹15,000 ceiling, or ESI without a formula, is upgraded
    // to the canonical statutory master (capped Gross − HRA EPF / gross-based
    // ESIC) so the contract shows ₹1,800 / ₹1,950 and the correct ESIC.
    const canonical = canonicalStatutoryMaster(resolved ?? b, costComponents);
    return canonical ?? resolved;
  };


  const overlay = (b: BenefitItem): BenefitItem => {
    // Older contract rows may carry a deleted/replaced component ID. Recover
    // the current master by its stable display name so formula updates apply.
    const m = findMaster(b);
    if (!m) return b;
    const synced: BenefitItem = {
      ...b,
      costComponentId: m.id,
      name: m.name,
      calcType: m.calcType,
      percentage: m.percentage,
      baseComponents: m.baseComponents,
      capAmount: m.capAmount,
      capFlatAmount: m.capFlatAmount,
      formulaMode: m.formulaMode ?? null,
      formulaExpression: m.formulaExpression ?? null,
      formulaVersion: m.formulaVersion ?? null,
    };
    const unchanged =
      b.costComponentId === synced.costComponentId &&
      b.name === synced.name &&
      b.calcType === synced.calcType &&
      b.percentage === synced.percentage &&
      JSON.stringify(b.baseComponents) === JSON.stringify(synced.baseComponents) &&
      b.capAmount === synced.capAmount &&
      b.capFlatAmount === synced.capFlatAmount &&
      b.formulaMode === synced.formulaMode &&
      b.formulaExpression === synced.formulaExpression &&
      b.formulaVersion === synced.formulaVersion;
    return unchanged ? b : synced;
  };
  const benefitsStep = (prev: BenefitItem[]) => {
    const next = prev.map(overlay);
    return next.some((b, i) => b !== prev[i]) ? next : prev;
  };
  const deductionsStep = (prev: BenefitItem[]) => {
    const next = prev.map((b) => {
      const synced = overlay(b);
      if (synced === b) return b;
      return synced.calcType === "percentage" || hasConfiguredFormula(synced)
        ? { ...synced, amount: computeBenefitAmount(synced, components, benefits, allowanceTypes) }
        : synced;
    });
    return next.some((b, i) => b !== prev[i]) ? next : prev;
  };

  const employerStep = (prev: BenefitItem[]) => {
    const synced = prev.map(overlay);
    const referencesCtc = (b: BenefitItem) =>
      formulaReferencesCtc(b.formulaExpression) ||
      normalizeBaseComponents(b.baseComponents).some((base) => /^(total\s+)?ctc$/i.test(base.label.trim()));
    const firstPass = synced.map((b) =>
      (b.calcType === "percentage" || hasConfiguredFormula(b)) && !referencesCtc(b)
        ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
        : b,
    );
    const ctcContributions = firstPass.filter((b) => !referencesCtc(b) && !isBillingAddOn(b));
    const next = applyCtcPass(firstPass, ctcContributions, (b, base) =>
      computeBenefitAmount(b, components, benefits, allowanceTypes, base),
      (b) => (b.calcType === "percentage" || hasConfiguredFormula(b)) && referencesCtc(b),
    );
    return next.some((b, i) => b !== prev[i]) ? next : prev;
  };
  return { benefits: benefitsStep, deductions: deductionsStep, employer: employerStep };
}

/** Lines a saved role starts with when the editor opens (before the settle steps). */
export function loadResourceLinesForEditor(initial: ContractResource, allowanceTypes: AllowanceType[]) {
  const components = initial.components.map((c) => syncResourceComponentMasterFields(c, allowanceTypes));
  const loadedBenefits = initial.benefits.map(cloneBenefitItem);
  const deductions = (initial.deductions ?? []).map(cloneBenefitItem);
  const loadedEmployer = (initial.employerContributions ?? []).map(cloneBenefitItem);
  const addOns = normalizeBillingAddOns(loadedBenefits, loadedEmployer);
  return { components, benefits: addOns.benefits, deductions, employerContributions: addOns.employerContributions };
}

/** "+ Add" button with a searchable list (keeps its own open/search state). */
/** A line's formula as people read it (preset JSON configs shown as their expression). */
export function readableFormula(l: { formulaMode?: string | null; formulaExpression?: string | null }): string {
  const raw = String(l.formulaExpression ?? "").trim();
  const cfg = parseFormulaConfig(l.formulaMode || (raw.startsWith("{") ? "preset" : "advanced"), raw);
  if (!cfg) return raw;
  try { return cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression; } catch { return raw; }
}

/**
 * Master pickers read in a fixed order: EPF, EPF admin/EDLI, ESIC, PT, LWF, then the rest — each
 * group by rate then name (natural order, so 12% before 13%), one clean list on every contract form.
 */
const MASTER_GROUPS: RegExp[] = [/\bE?PF\b(?!.*admin)/i, /admin|edli/i, /\besic?\b/i, /\b(pt|professional tax)\b/i, /\blwf|labour welfare/i];
export function sortMasterOptions<T extends { name: string }>(list: T[]): T[] {
  const group = (n: string) => { const i = MASTER_GROUPS.findIndex((r) => r.test(n)); return i < 0 ? MASTER_GROUPS.length : i; };
  const side = (n: string) => (/^EE\b/i.test(n) ? 0 : /^ER\b/i.test(n) ? 1 : 2);
  return [...list].sort((a, b) => group(a.name) - group(b.name) || side(a.name) - side(b.name) || a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
}

/** Sections any contract line can be moved between (billing and salary alike). */
export type LineSection = "components" | "deductions" | "employerContributions";
export const LINE_SECTION_LABEL: Record<LineSection, string> = { components: "Earnings (in gross)", employerContributions: "Employer contributions", deductions: "Deductions" };

/**
 * A line moved to another section (owner 16-Dec: e.g. Bonus from gross to employer contributions in
 * salary). It keeps its name, amount and its own formula (unless the formula reads the billing base,
 * which only exists after CTC); earnings ↔ contribution/deduction swaps the line shape. Periodic
 * payout stays on earnings only.
 */
export function moveLineToSection(line: ResourceComponent | BenefitItem, to: LineSection, amount: number): ResourceComponent | BenefitItem {
  const l = line as Partial<ResourceComponent> & Partial<BenefitItem>;
  const isComponent = !("baseComponents" in l) && "allowanceId" in l;
  const keepFormula = hasConfiguredFormula(l as BenefitItem) && !formulaReferencesBillingBase(String(l.formulaExpression ?? ""));
  const formula = keepFormula
    ? { formulaMode: l.formulaMode ?? null, formulaExpression: l.formulaExpression ?? null, formulaVersion: l.formulaVersion ?? null }
    : { formulaMode: null, formulaExpression: null, formulaVersion: null };
  const id = l.costComponentId || l.allowanceId || `moved-${slugifyVar(String(l.name ?? "line"))}`;
  const amt = Math.round((Number(amount) || 0) * 100) / 100;
  if (to === "components") {
    if (isComponent) return { ...(line as ResourceComponent), billingAddOn: undefined } as ResourceComponent;
    return {
      allowanceId: id, costComponentId: l.costComponentId ?? null, name: String(l.name ?? ""), amount: amt, includeInOt: false,
      calcType: keepFormula ? undefined : "fixed", ...formula, roundOff: l.roundOff, unroundedAmount: null,
      contractOverride: keepFormula ? false : true, fixedCalcMethod: l.fixedCalcMethod, fixedDutyComponents: l.fixedDutyComponents, fixedDutyDivisor: l.fixedDutyDivisor,
      ...(l.billingAddOn === false ? { billingAddOn: false } : {}),
    } as ResourceComponent;
  }
  if (!isComponent) {
    const { payout: _p, ...rest } = line as BenefitItem;
    return { ...(to === "employerContributions" ? (line as BenefitItem) : rest), billingAddOn: l.billingAddOn === false ? false : undefined } as BenefitItem;
  }
  const benefitKeep = keepFormula;
  return {
    costComponentId: id, name: String(l.name ?? ""), amount: amt, state: "N/A",
    calcType: benefitKeep ? "percentage" : "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null,
    deductionCalcType: "earned_salary", ...formula, roundOff: l.roundOff, unroundedAmount: null, contractOverride: !benefitKeep,
    ...(to === "employerContributions" && l.payout ? { payout: l.payout } : {}),
    fixedCalcMethod: l.fixedCalcMethod ?? "flat", fixedDutyComponents: l.fixedDutyComponents, fixedDutyDivisor: l.fixedDutyDivisor,
    ...(l.billingAddOn === false ? { billingAddOn: false } : {}),
  } as BenefitItem;
}
