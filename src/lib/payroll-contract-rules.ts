import { payItemKey } from "./pay-item-names";
import { statutoryHead } from "./statutory-heads";
import { evaluateExpression, expressionVariables, parseFormulaConfig, presetToExpression } from "./formula-engine";
import { esiCeilingDecision, esiFormulaStopsForMonth, EXTRA_DUTY_COMPONENT_RE, zeroEsiAboveCeiling, type ContractResourceLike, type WageComputation } from "./payroll-calc";

export type PayrollContractIssue = {
  kind: "exact_duplicate" | "possible_duplicate" | "missing_setting" | "invalid_formula" | "monthly_cap";
  side: string;
  component: string;
  detail: string;
  blocking: boolean;
  amount?: number;
};

/** The payment's name, not the components mentioned inside its calculation base. */
export function payrollComponentKey(name: string): string {
  const heading = name.split("(")[0]?.trim() ?? name;
  if (/^(nfh|national\s*(?:festival\s*)?holidays?)\b/i.test(heading)) return "nfh";
  return payItemKey(heading);
}

/** PF administration, EPS and ED insurance are different liabilities from PF. */
export function payrollLiabilityKey(name: string): string {
  const heading = name.split("(")[0]?.trim() ?? name;
  const head = statutoryHead(heading);
  if (head === "epf" && !/admin|adm\b|edli|\beps\b|pension/i.test(heading)) return "epf";
  if (head === "esic" && !/extra\s*duty|\bed\b/i.test(heading)) return "esic";
  if (head === "pt" || head === "lwf") return head;
  return payrollComponentKey(name);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Compare calculation settings, not labels or catalog IDs. */
export function payrollLineSignature(line: { name: string; amount: unknown }): string {
  const ignored = new Set(["name", "allowanceId", "costComponentId", "formulaVersion"]);
  const fields = Object.fromEntries(Object.entries(line).filter(([k, v]) => !ignored.has(k) && v != null));
  if (typeof fields["formulaExpression"] === "string") fields["formulaExpression"] = fields["formulaExpression"].replace(/\s+/g, "").toLowerCase();
  fields["amount"] = Number(line.amount) || 0;
  return stable(fields);
}

function activeCalculation(line: { amount: unknown; formulaExpression?: string | null; percentage?: unknown }): boolean {
  return Number(line.amount) !== 0 || Number(line.percentage) > 0 || Boolean(line.formulaExpression?.trim() && !/^\(?\s*0(?:\.0+)?\s*\)?$/.test(line.formulaExpression.trim()));
}

/** A constant formula is a monthly charge, not a fresh charge for each rate segment. */
export function isMonthlyFlatPayrollLine(line: { formulaMode?: string | null; formulaExpression?: string | null; calcType?: string | null; deductionCalcType?: string | null; fixedCalcMethod?: string | null }): boolean {
  if (line.fixedCalcMethod === "per_duty") return false;
  if (line.formulaExpression?.trim()) {
    const cfg = parseFormulaConfig(line.formulaMode, line.formulaExpression);
    if (cfg?.mode === "advanced") {
      const identifiers = cfg.expression.match(/[a-z_][a-z0-9_]*/gi) ?? [];
      return identifiers.every((id) => /^(min|max|abs|floor|ceil|round)$/i.test(id));
    }
    return cfg?.mode === "preset" && cfg.preset.base.kind === "fixed_amount" && !cfg.preset.multipliers?.length && (!cfg.preset.divisor || cfg.preset.divisor === "none");
  }
  return line.deductionCalcType === "fixed_amount" || (line.calcType === "fixed" && line.fixedCalcMethod === "flat");
}

export function savedPayrollPfCap(line: { name: string; capFlatAmount?: unknown; capAmount?: unknown; percentage?: unknown; payrollMonthlyCap?: unknown }): number {
  if (payrollLiabilityKey(line.name) !== "epf") return 0;
  if (Number(line.payrollMonthlyCap) > 0) return Number(line.payrollMonthlyCap);
  return Number(line.capFlatAmount) > 0 ? Number(line.capFlatAmount) : Number(line.capAmount) > 0 && Number(line.percentage) > 0 ? Number(line.capAmount) * Number(line.percentage) / 100 : 0;
}

/** PF, its administration, EPS and EDLI: all charged on wages up to the same monthly PF limit. */
const isPfFamily = (name: string) => statutoryHead(name.split("(")[0]?.trim() ?? name) === "epf";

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
  // `if(...)` is read as a limit on PF lines only: elsewhere it is a slab or a condition, not a ceiling.
  const byCondition = !/\bmin\s*\(/i.test(expr);
  if (byCondition && !(/\bif\s*\(/i.test(expr) && isPfFamily(line.name))) return 0;
  let limit = formulaLimits.get(expr);
  if (limit === undefined) formulaLimits.set(expr, (limit = saturationOf(expr, byCondition)));
  return limit;
}

const formulaLimits = new Map<string, number>();
function saturationOf(expr: string, byCondition: boolean): number {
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
  // A condition may also drop to less than it charged before (nothing above ₹15,000): that is no ceiling.
  if (byCondition) for (const on of [vars, ...vars.map((k) => [k])])
    for (let v = 250; v <= 100_000; v += 250) if (!(at(on, v) <= limit + 0.005)) return 0;
  return limit > 0 && limit < PROBE / 100 ? Math.round(limit * 100) / 100 : 0;
}

export function prepareContractPayrollResource(resource: ContractResourceLike) {
  const issues: PayrollContractIssue[] = [];
  const clean = <T extends { name: string; amount: unknown }>(items: T[], side: string): T[] => {
    const seen = new Map<string, T[]>();
    const out: T[] = [];
    for (const item of items) {
      const key = side === "components" || side === "benefits" ? payrollComponentKey(item.name) : payrollLiabilityKey(item.name);
      const previous = seen.get(key) ?? [];
      const exact = previous.some((p) => payrollLineSignature(p) === payrollLineSignature(item));
      if (exact) {
        issues.push({ kind: "exact_duplicate", side, component: item.name, detail: "Identical saved calculation repeated on the same side; applied once. Source contract retained.", blocking: false, amount: Number(item.amount) || 0 });
        continue;
      }
      if (previous.some(activeCalculation) && activeCalculation(item)) {
        issues.push({ kind: "possible_duplicate", side, component: item.name, detail: "Repeated component has different saved settings. Resolve the contract before processing; no rate was selected by assumption.", blocking: true, amount: Number(item.amount) || 0 });
      }
      seen.set(key, [...previous, item]);
      out.push(item);
    }
    return out;
  };
  const cleaned: ContractResourceLike = {
    ...resource,
    components: clean(resource.components, "components"),
    benefits: clean(resource.benefits, "benefits"),
    deductions: clean(resource.deductions, "deductions"),
    employerContributions: clean(resource.employerContributions, "employerContributions"),
  };
  const base = cleaned.payrollDayBase;
  if (!base || ((base.method === "fixed_days" || base.method === "fixed_annual_average") && !(Number(base.fixedDays) > 0)) || (base.method === "actual_minus_weekly_off" && base.weeklyOffDay == null) || (base.method === "custom_weekdays" && !base.includedWeekdays?.length)) {
    issues.push({ kind: "missing_setting", side: "contract", component: "Payroll day base", detail: "A valid saved payroll divisor is required; no default day count was invented.", blocking: true });
  }
  for (const side of ["deductions", "employerContributions"] as const) {
    for (const line of cleaned[side]) {
      if (!line.formulaExpression?.trim() && line.calcType === "percentage" && (!(Number(line.percentage) >= 0) || line.percentage == null || !line.baseComponents?.length)) {
        issues.push({ kind: "missing_setting", side, component: line.name, detail: "Percentage and calculation base must be saved on the contract; statutory defaults were not substituted.", blocking: true });
      }
    }
  }
  return { resource: cleaned, issues };
}

/** ESIC eligibility is tested on the person's whole month: two roles each under the limit can be a month above it. */
function applyMonthEsiLimit(rows: { id: string; wages: WageComputation | null; calculationIssues: PayrollContractIssue[]; resource?: ContractResourceLike | null }[]): void {
  const byPerson = new Map<string, typeof rows>();
  for (const row of rows) if (row.wages) byPerson.set(row.id, [...(byPerson.get(row.id) ?? []), row]);
  for (const lines of byPerson.values()) {
    if (lines.length < 2) continue;
    const month = lines.flatMap((r) => r.wages!.components ?? []);
    for (const row of lines) {
      const wages = row.wages!;
      const own = wages.components ?? [];
      const above = (items: WageComputation["components"]) => {
        const regular = items.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name));
        return esiCeilingDecision({
          deductions: wages.deductions, employerContributions: wages.employerContributions, rateComponents: row.resource?.components ?? [], earnedComponents: regular,
          earnedGrossExcludingEd: Math.round(regular.reduce((n, c) => n + (Number(c.amount) || 0), 0) * 100) / 100, savedContractOnly: true,
        }).above;
      };
      // Only when the other roles' pay is what crosses the limit; a limit tested on the pay rate stays per role.
      const crossed = above(month) && !above(own);
      for (const side of ["deductions", "employerContributions"] as const) {
        const before = wages[side];
        const after = (crossed ? zeroEsiAboveCeiling(before) : before).map((l) => l.amount > 0 && esiFormulaStopsForMonth(l, own, month) ? { ...l, amount: 0 } : l);
        after.forEach((l, i) => {
          if (l.amount !== before[i]!.amount) row.calculationIssues.push({ kind: "monthly_cap", side, component: l.name, detail: "This employee's pay over all duty lines of the month is above the ESIC limit saved on the contract.", blocking: false, amount: before[i]!.amount });
        });
        wages[side] = after;
      }
    }
  }
}

/** One explicit saved PF money cap across an employee's duty lines, not one cap per role. */
export function applySavedPayrollMonthlyCaps<T extends { id: string; wages: WageComputation | null; calculationIssues: PayrollContractIssue[]; totals?: { tDays?: number } | null; resource?: ContractResourceLike | null }>(rows: T[]): void {
  // What each earlier duty line of the person took of a monthly limit. Lines on different percentages share
  // the same wage limit, so an amount counts in proportion (1,560 of 1,800 = 1,300 of 1,500).
  const used = new Map<string, { amount: number; limit: number }[]>();
  const usedOf = (key: string, limit: number) => (used.get(key) ?? []).reduce((n, u) => n + (u.limit === limit ? u.amount : u.amount * limit / u.limit), 0);
  const use = (key: string, amount: number, limit: number) => used.set(key, [...(used.get(key) ?? []), { amount, limit }]);
  const caps = new Map<string, number>();
  const monthly = new Map<string, { signature: string; amount: number }>();
  // An employee who splits the month across roles carries the same monthly charge on
  // each role's line. Charges already prorated by duty days add up to one month and
  // stay on every line; a full monthly charge applies once, on the line with the most
  // duty days (that role's saved amount), so it is neither doubled nor guessed.
  const settled = new Set<string>();
  {
    const savedAmount = (row: T, side: "deductions" | "employerContributions", name: string) =>
      Number((row.resource?.[side] ?? []).find((l) => l.name === name)?.amount ?? NaN);
    const byPerson = new Map<string, T[]>();
    for (const row of rows) if (row.wages) byPerson.set(row.id, [...(byPerson.get(row.id) ?? []), row]);
    for (const [, lines] of byPerson) {
      if (lines.length < 2) continue;
      const main = lines.reduce((a, b) => (Number(b.totals?.tDays) || 0) > (Number(a.totals?.tDays) || 0) ? b : a);
      for (const side of ["deductions", "employerContributions"] as const) {
        const groups = new Map<string, { row: T; line: WageComputation["deductions"][number] }[]>();
        for (const row of lines) for (const line of row.wages![side]) {
          if (!isMonthlyFlatPayrollLine(line) || !(line.amount > 0)) continue;
          const k = payrollLiabilityKey(line.name);
          groups.set(k, [...(groups.get(k) ?? []), { row, line }]);
        }
        for (const [liability, hits] of groups) {
          if (new Set(hits.map((h) => h.row)).size < 2) continue;
          const prorated = hits.every((h) => { const s = savedAmount(h.row, side, h.line.name); return Number.isFinite(s) && h.line.amount < s - 0.01; });
          const keepRow = prorated ? null : hits.some((h) => h.row === main) ? main : hits[0].row;
          for (const h of hits) {
            settled.add(`${h.row.id}|${side}|${liability}`);
            if (keepRow && h.row !== keepRow) {
              h.row.calculationIssues.push({ kind: "exact_duplicate", side, component: h.line.name, detail: "Monthly charge applied once, on this employee's main duty line. Source rates retained.", blocking: false, amount: h.line.amount });
              h.row.wages![side] = h.row.wages![side].map((l) => (l === h.line ? { ...l, amount: 0 } : l));
            }
          }
        }
      }
    }
  }
  applyMonthEsiLimit(rows);
  for (const row of rows) {
    const wages = row.wages;
    if (!wages) continue;
    for (const side of ["deductions", "employerContributions"] as const) {
      wages[side] = wages[side].map((line) => {
        const liability = payrollLiabilityKey(line.name);
        if (isMonthlyFlatPayrollLine(line) && line.amount > 0 && !settled.has(`${row.id}|${side}|${liability}`)) {
          const key = `${row.id}|${side}|${liability}`;
          const previous = monthly.get(key);
          const signature = payrollLineSignature(line);
          if (previous && previous.signature === signature) {
            row.calculationIssues.push({ kind: "exact_duplicate", side, component: line.name, detail: "Same saved monthly charge on another duty line; applied once for this employee. Source rates retained.", blocking: false, amount: line.amount });
            return { ...line, amount: 0 };
          }
          if (previous) row.calculationIssues.push({ kind: "possible_duplicate", side, component: line.name, detail: "Different saved monthly charges for this employee's duty lines; review before processing.", blocking: true, amount: line.amount });
          monthly.set(key, { signature, amount: line.amount });
        }
        if (!(line.amount > 0)) return line;
        const cap = savedPayrollPfCap(line);
        if (!(cap > 0)) {
          // The limit is written only inside the line's own formula: still one limit a month for the person.
          const limit = liability === "esic" || isPfFamily(line.name) ? lineMonthlyLimit(line) : 0;
          if (!(limit > 0)) return line;
          const key = `${row.id}|${side}|${liability}`;
          const already = usedOf(key, limit);
          const amount = already > 0 ? Math.round(Math.min(line.amount, Math.max(0, limit - already)) * 100) / 100 : line.amount;
          use(key, amount, limit);
          if (amount !== line.amount) row.calculationIssues.push({ kind: "monthly_cap", side, component: line.name, detail: `Applied the monthly limit of ₹${limit} in the saved formula across this employee's duty lines.`, blocking: false, amount: Math.round((line.amount - amount) * 100) / 100 });
          return amount === line.amount ? line : { ...line, amount };
        }
        const key = `${row.id}|${side}|epf`;
        const previousCap = caps.get(key);
        if (previousCap != null && Math.abs(previousCap - cap) > 0.01) {
          row.calculationIssues.push({ kind: "missing_setting", side, component: line.name, detail: "Different saved monthly PF limits across this employee's designations; no second independent monthly limit was assumed.", blocking: true });
          return line;
        }
        caps.set(key, cap);
        const already = usedOf(key, cap);
        const amount = Math.round(Math.min(line.amount, Math.max(0, cap - already)) * 100) / 100;
        use(key, amount, cap);
        if (amount !== line.amount) row.calculationIssues.push({ kind: "monthly_cap", side, component: line.name, detail: "Applied the contract's explicit monthly PF cap across this employee's duty lines.", blocking: false, amount: Math.round((line.amount - amount) * 100) / 100 });
        return { ...line, amount };
      });
    }
    wages.totalDeductions = Math.round(wages.deductions.reduce((n, x) => n + x.amount, 0) * 100) / 100;
    wages.totalEmployerContributions = Math.round(wages.employerContributions.reduce((n, x) => n + x.amount, 0) * 100) / 100;
    wages.netPay = Math.max(0, Math.round((wages.earnedGross - wages.totalDeductions) * 100) / 100);
    wages.employerCost = Math.round((wages.earnedGross + wages.totalEmployerContributions) * 100) / 100;
  }
}