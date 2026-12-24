import { computeWages, esiCeilingDecision, EXTRA_DUTY_COMPONENT_RE, zeroEsiAboveCeiling, isMissingStandardPayItemVar, isOptionalAllowanceVar, unknownFormulaVariables, type AttendanceTotals, type ContractResourceLike, type WageComponent, type WageComputation } from "./payroll-calc";
import { isBillingAddOn } from "./contract-billing-addons";
import { isMonthlyFlatPayrollLine, payrollComponentKey, payrollLiabilityKey, prepareContractPayrollResource, savedPayrollPfCap, type PayrollContractIssue } from "./payroll-contract-rules";
import { errorText } from "@/lib/form-copy";
import { evaluateExpression, expressionVariables, parseFormulaConfig, presetToExpression } from "./formula-engine";

export type PreparedPayrollRateSegment = { from: string; to: string; resource: ContractResourceLike };

const PROBE = 1e9;
/**
 * The most a deduction / employer line can come to in one month: the saved EPF cap, or the value a
 * formula saturates at (`min(gross - hra, 15000) * 0.13` → 1,950), found by giving every variable a
 * huge value twice. 0 = no monthly limit (the line keeps growing with pay, or saturates at 0).
 */
export function lineMonthlyLimit(line: { name: string; formulaMode?: string | null; formulaExpression?: string | null; capFlatAmount?: unknown; capAmount?: unknown; percentage?: unknown }): number {
  const saved = savedPayrollPfCap(line);
  if (saved > 0) return saved;
  if (!line.formulaExpression?.trim()) return 0;
  const cfg = parseFormulaConfig(line.formulaMode ?? "advanced", line.formulaExpression);
  if (!cfg) return 0;
  const expr = cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression;
  if (!/\bmin\s*\(/i.test(expr)) return 0;
  const vars = expressionVariables(expr);
  if (!vars.length) return 0;
  const at = (on: string[], v: number) => {
    try { return evaluateExpression(expr, Object.fromEntries(vars.map((k) => [k, on.includes(k) ? v : 0]))); } catch { return NaN; }
  };
  // Every variable high together, then each alone (so "gross - hra" is not cancelled out).
  // Any probe that keeps rising means the line has no monthly limit (a deducted variable only falls).
  let limit = 0;
  for (const on of [vars, ...(vars.length > 1 ? vars.map((k) => [k]) : [])]) {
    const a = at(on, PROBE), b = at(on, PROBE * 2);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    if (b > a + 0.005) return 0;           // still rising with pay → no limit
    if (Math.abs(a - b) < 0.005 && a > limit) limit = a;
  }
  return limit > 0 && limit < PROBE / 100 ? cents(limit) : 0;
}
export type PayrollRateBreakdown = { from: string; to: string; totals: AttendanceTotals; wages: WageComputation | null; issues: PayrollContractIssue[] };
const cents = (n: number) => Math.round(n * 100) / 100;

/** Retains the whole-period divisor but evaluates each formula on that window's actual duties. */
export function computeContractRateSegments(input: {
  segments: PreparedPayrollRateSegment[];
  periodDates: string[];
  totalsForWindow: (from: string, to: string) => AttendanceTotals;
  options: NonNullable<Parameters<typeof computeWages>[3]>;
}) {
  const breakdown: PayrollRateBreakdown[] = [];
  const issues: PayrollContractIssue[] = [];
  const amounts = { components: new Map<string, WageComponent>(), benefits: new Map<string, WageComponent>(), deductions: new Map<string, WageComponent>(), employerContributions: new Map<string, WageComponent>(), billingAddOns: new Map<string, WageComponent>() };
  const pfCaps = new Map<string, number>();
  // Monthly limits per line (PF ₹15,000 ceiling etc.): each window is worked out on its own duties,
  // so two windows under the limit could add up to more than one month may ever carry.
  const monthLimits = new Map<string, number>();
  let windowsWithPay = 0;
  let lastPaid: ContractResourceLike | null = null;
  const monthlyAmounts = new Map<string, number>();
  let activeWeight = 0;
  let first: WageComputation | null = null;
  let totalOt = 0, totalOtDuties = 0;
  for (const segment of input.segments) {
    const weight = input.periodDates.filter((d) => d >= segment.from && d <= segment.to).length / input.periodDates.length;
    const prepared = prepareContractPayrollResource(segment.resource);
    // The saved monthly cap is date-weighted only if the rate itself changes inside this period.
    for (const side of ["deductions", "employerContributions"] as const) {
      for (const line of prepared.resource[side]) {
        const cap = savedPayrollPfCap(line);
        if (cap > 0) {
          const key = `${side}|${payrollLiabilityKey(line.name)}`;
          pfCaps.set(key, (pfCaps.get(key) ?? 0) + cap * weight);
        }
      }
    }
    const totals = input.totalsForWindow(segment.from, segment.to);
    if (totals.pDays + totals.otDays + totals.phDays + totals.otherPaidDays <= 0) continue;
    if (totals.pDays + totals.phDays + totals.otherPaidDays > 0) activeWeight += weight;
    for (const side of ["components", "benefits", "deductions", "employerContributions"] as const) {
      for (const line of prepared.resource[side]) {
        const names = prepared.resource.components.map((c) => c.name);
        // A reliever / management-fee formula may name the role's other billing add-on line
        // (e.g. reliever = (total_ctc + service_charge_to_the_agency) / 6), exactly as the
        // contract and invoice resolve it; add-ons never change wages.
        const addOnNames = isBillingAddOn(line)
          ? [...prepared.resource.employerContributions, ...prepared.resource.benefits].filter((l) => l !== line && isBillingAddOn(l)).map((l) => l.name)
          : [];
        const unknown = unknownFormulaVariables(line.formulaExpression, [...names, ...addOnNames]);
        // An allowance / standard pay item this role doesn't have evaluates to 0 by design → warn only.
        const isOptional = (v: string) => isOptionalAllowanceVar(v) || isMissingStandardPayItemVar(v, names);
        const optional = unknown.filter(isOptional);
        const hard = unknown.filter((v) => !isOptional(v));
        if (hard.length) prepared.issues.push({ kind: "invalid_formula", side, component: line.name, detail: `Unknown saved formula variables: ${hard.join(", ")}`, blocking: true });
        if (optional.length) prepared.issues.push({ kind: "invalid_formula", side, component: line.name, detail: `No such pay line on this designation, counted as 0: ${optional.join(", ")}`, blocking: false });
      }
    }
    const scoped = prepared.issues.map((i) => ({ ...i, detail: `${segment.from} to ${segment.to}: ${i.detail}` }));
    let wages: WageComputation | null = null;
    if (!scoped.some((i) => i.blocking)) {
      try {
        wages = computeWages(totals, prepared.resource, input.periodDates.length, { ...input.options, savedContractOnly: true });
      } catch (error) {
        scoped.push({ kind: "invalid_formula", side: "contract", component: "Saved rate", detail: `${segment.from} to ${segment.to}: ${errorText(error, "Invalid saved formula")}`, blocking: true });
      }
    }
    issues.push(...scoped);
    breakdown.push({ from: segment.from, to: segment.to, totals, wages, issues: scoped });
    if (!wages) continue;
    first ??= wages;
    windowsWithPay += 1;
    lastPaid = prepared.resource;
    for (const side of ["deductions", "employerContributions"] as const) {
      for (const line of prepared.resource[side]) {
        const limit = lineMonthlyLimit(line);
        if (limit <= 0) continue;
        const key = `${side}|${payrollLiabilityKey(line.name)}`;
        monthLimits.set(key, Math.max(monthLimits.get(key) ?? 0, limit));
      }
    }
    totalOt += wages.totalOtAmount;
    totalOtDuties += totals.otDays;
    for (const side of ["components", "benefits", "deductions", "employerContributions", "billingAddOns"] as const) {
      for (const line of wages[side] ?? []) {
        const key = side === "components" || side === "benefits" ? payrollComponentKey(line.name) : payrollLiabilityKey(line.name);
        const previous = amounts[side].get(key);
        const monthly = side !== "components" && isMonthlyFlatPayrollLine(line);
        amounts[side].set(key, { ...line, amount: cents((previous?.amount ?? 0) + line.amount * (monthly ? weight : 1)) });
        if (monthly) monthlyAmounts.set(`${side}|${key}`, (monthlyAmounts.get(`${side}|${key}`) ?? 0) + line.amount * weight);
      }
    }
  }
  if (!first || issues.some((i) => i.blocking)) return { wages: null, issues, breakdown };
  // Fixed monthly items still apply once when the employee only worked in one rate window.
  // Do not accidentally turn a fixed tax/recovery into an attendance-prorated deduction.
  if (activeWeight > 0 && activeWeight < 1) {
    for (const side of ["benefits", "deductions", "employerContributions", "billingAddOns"] as const) {
      for (const [key, line] of amounts[side]) {
        const monthly = monthlyAmounts.get(`${side}|${key}`) ?? 0;
        amounts[side].set(key, { ...line, amount: cents(line.amount - monthly + monthly / activeWeight) });
      }
    }
  }
  const components = [...amounts.components.values()];
  const benefits = [...amounts.benefits.values()];
  const capped = (side: "deductions" | "employerContributions") => [...amounts[side].values()].map((line) => {
    const key = `${side}|${payrollLiabilityKey(line.name)}`;
    const cap = pfCaps.get(key);
    const limit = windowsWithPay > 1 ? monthLimits.get(key) ?? 0 : 0;
    const held = limit > 0 && line.amount > limit ? { ...line, amount: cents(limit) } : line;
    return cap && cap > 0 ? { ...held, payrollMonthlyCap: cents(cap) } : held;
  });
  let deductions = capped("deductions"), employerContributions = capped("employerContributions");
  // ESIC eligibility is a monthly test too: two windows each under ₹21,000 can be a month above it.
  // Same shared rule as computeWages (`esiCeilingDecision`), on the whole month's earnings.
  if (windowsWithPay > 1 && lastPaid) {
    const monthBase = components.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name));
    const esi = esiCeilingDecision({
      deductions: lastPaid.deductions,
      employerContributions: lastPaid.employerContributions,
      rateComponents: lastPaid.components as never,
      earnedComponents: monthBase,
      earnedGrossExcludingEd: cents(monthBase.reduce((x, c) => x + (Number(c.amount) || 0), 0)),
      savedContractOnly: true,
    });
    if (esi.hasSavedCeiling && esi.above) {
      deductions = zeroEsiAboveCeiling(deductions);
      employerContributions = zeroEsiAboveCeiling(employerContributions);
    }
  }
  const earnedGross = cents(components.reduce((s, l) => s + l.amount, 0));
  const totalDeductions = cents(deductions.reduce((s, l) => s + l.amount, 0));
  const totalEmployerContributions = cents(employerContributions.reduce((s, l) => s + l.amount, 0));
  const billingAddOns = [...amounts.billingAddOns.values()];
  const wages: WageComputation = { ...first, components, benefits, deductions, employerContributions, billingAddOns, totalBillingAddOns: cents(billingAddOns.reduce((s, l) => s + l.amount, 0)), earnedGross, totalDeductions, totalEmployerContributions, netPay: Math.max(0, cents(earnedGross - totalDeductions)), employerCost: cents(earnedGross + totalEmployerContributions), totalOtAmount: cents(totalOt), otDuties: totalOtDuties };
  return { wages, issues, breakdown };
}