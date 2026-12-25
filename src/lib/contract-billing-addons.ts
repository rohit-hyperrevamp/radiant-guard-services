// Recompute formula-driven billing add-ons (reliever charges, management fee)
// against the LIVE Total CTC of a contract resource line.
//
// Why: `contract_resources` stores a rupee snapshot of every line. When a
// formula master changes (e.g. reliever moves from "1/6 of wages" to
// "1/6 of Total CTC"), the stored amount stays frozen until somebody opens the
// contract line and hits Save. The contract editor already evaluates live, so
// the contract card looked right while invoices (which consume the stored
// amounts) silently billed the old value.
//
// Consumers should call `refreshBillingAddOns` right after
// `hydrateFormulasFromMaster`, so the money that gets billed always follows the
// current master formula without re-saving contracts.

import {
  evaluateFormula,
  parseFormulaConfig,
  slugifyVar,
  type FormulaContext,
} from "@/lib/formula-engine";

export type AddOnLine = {
  name: string;
  amount: number | string | null;
  calcType?: string | null;
  costComponentId?: string | null;
  allowanceId?: string | null;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  roundOff?: boolean | null;
  [k: string]: unknown;
};

export type AddOnResource = {
  components?: AddOnLine[];
  benefits?: AddOnLine[];
  deductions?: AddOnLine[];
  employerContributions?: AddOnLine[];
  [k: string]: unknown;
};

/**
 * Reliever charges and the management fee (also called "Service Charges" / agency fee) are
 * Radiant's billed margin: they live in the contract's dedicated Reliever / Management Fee
 * slots and must never count as an employer contribution or a deduction. A statutory line
 * (EPF / ESI / EDLI / LWF / PT…) that merely names "Reliever" in its wage base stays statutory.
 */
const STATUTORY_HEAD = /^\s*(?:(?:ER|EE|Employer|Employee|PFL)\s+)?(?:E?PF|ESI[C]?|EDLI|LWF|PT|Professional\s+Tax|Gratuity)\b/i;
const lineHead = (name: string) => name.replace(/\([^)]*\)/g, " ").trim() || name;
export const isStatutoryLine = (x: { name?: unknown }) => STATUTORY_HEAD.test(String(x?.name ?? ""));
/**
 * A reliever / management-fee line the user deliberately PLACED as an ordinary line
 * (earnings → gross, a deduction, or an employer contribution) — in billing or in the
 * salary structure. It then counts exactly like any line of that section, never as an add-on.
 * `billing_add_on: false` is the same marker on payroll snapshot lines.
 */
export const isPlacedAsOrdinaryLine = (x: unknown) => {
  const o = x as { billingAddOn?: unknown; billing_add_on?: unknown } | null | undefined;
  return o?.billingAddOn === false || o?.billing_add_on === false;
};
export const isMgmtFeeLine = (x: { name?: unknown }) => {
  const n = String(x?.name ?? "");
  if (isStatutoryLine(x) || isPlacedAsOrdinaryLine(x)) return false;
  return /management\s*fee|\bmgmt\s*fee\b/i.test(n) || /management\s*charges?|service\s*(?:fees?|charges?)|agency\s*(?:fees?|charges?)/i.test(lineHead(n));
};
// "Management Fee 10% (CTC + Reliever)" names its base, it is not a reliever.
export const isRelieverLine = (x: { name?: unknown }) =>
  /reliev/i.test(String(x?.name ?? "")) && !isMgmtFeeLine(x) && !isStatutoryLine(x) && !isPlacedAsOrdinaryLine(x);
export const isBillingAddOn = (x: { name?: unknown }) =>
  isRelieverLine(x) || isMgmtFeeLine(x);

/** Billing-rate formulas need the same late pass as CTC formulas. */
export function formulaReferencesBillingBase(expr: string | null | undefined): boolean {
  return /(?:^|[^a-z0-9])(?:(?:total_?)?ctc|billing_?rate)(?![a-z0-9])/i.test(String(expr ?? ""));
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const hasFormula = (l: AddOnLine) =>
  !!String(l.formulaExpression ?? "").trim();

function addAliases(ctx: FormulaContext, amount: number, labels: (string | null | undefined)[]) {
  for (const label of labels) {
    const key = slugifyVar(String(label ?? ""));
    if (key) (ctx as Record<string, number>)[key] = amount;
  }
}

export type AddOnOptions = {
  /** Calendar days of the billed period (days_in_month / working_days).
   *  Invoices pass their period length; omitted = the current month (contract editor). */
  daysInMonth?: number;
};

const currentMonthDays = () => new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();

/**
 * Live value for one add-on line. A custom / plain-fixed line (no formula)
 * keeps its entered amount; anything formula-driven is evaluated now.
 */
export function liveAddOnAmount(
  line: AddOnLine,
  resource: AddOnResource,
  extraEmployer: AddOnLine[] = [],
  options: AddOnOptions = {},
): number {
  if (!hasFormula(line)) return num(line.amount);
  const cfg = parseFormulaConfig(line.formulaMode ?? null, line.formulaExpression ?? null);
  if (!cfg || (cfg.mode === "advanced" && !cfg.expression?.trim())) return num(line.amount);

  const components = resource.components ?? [];
  const benefits = (resource.benefits ?? []).filter((b) => !isBillingAddOn(b));
  const employer = [
    ...(resource.employerContributions ?? []).filter((b) => !isBillingAddOn(b)),
    ...extraEmployer.filter((b) => !isBillingAddOn(b)),
  ];
  // Refreshed reliever lines handed in for the management-fee pass. They stay
  // out of Total CTC but must be visible to formulas such as
  // `(total_ctc + reliever_charges) * 0.10` and to `billing_rate`.
  const relieverLines = isMgmtFeeLine(line) ? extraEmployer.filter(isRelieverLine) : [];
  const relieverTotal = relieverLines.reduce((s, r) => s + num(r.amount), 0);

  const componentsTotal = components.reduce((s, c) => s + num(c.amount), 0);
  const benefitsTotal = benefits.reduce((s, b) => s + num(b.amount), 0);
  const employerTotal = employer.reduce((s, b) => s + num(b.amount), 0);
  const totalCtc = componentsTotal + benefitsTotal + employerTotal;
  const monthDays = options.daysInMonth && options.daysInMonth > 0 ? options.daysInMonth : currentMonthDays();

  const ctx: FormulaContext = {
    basic: 0,
    da: 0,
    gross: componentsTotal + benefitsTotal,
    earned_gross: componentsTotal,
    earnedgross: componentsTotal,
    earned_wages: componentsTotal,
    earnedwages: componentsTotal,
    ctc: totalCtc,
    total_ctc: totalCtc,
    billing_rate: totalCtc + relieverTotal,
    billingrate: totalCtc + relieverTotal,
    fixed_amount: num(line.amount),
    days_in_month: monthDays,
    working_days: monthDays,
  } as FormulaContext;

  for (const c of components) addAliases(ctx, num(c.amount), [c.name]);
  for (const b of benefits) addAliases(ctx, num(b.amount), [b.name]);
  for (const b of employer) addAliases(ctx, num(b.amount), [b.name]);
  for (const r of relieverLines) addAliases(ctx, num(r.amount), [r.name, "reliever_charges", "reliever"]);
  // A fixed (formula-less) service charge / management fee can be named by a reliever formula
  // whose client sheet takes 1/6th of salary + service charge — reference only, never in CTC.
  if (isRelieverLine(line))
    for (const m of [...(resource.employerContributions ?? []), ...(resource.benefits ?? [])])
      if (isMgmtFeeLine(m) && !hasFormula(m)) addAliases(ctx, num(m.amount), [m.name]);

  const r = evaluateFormula(cfg, ctx);
  if (r.error) return num(line.amount);
  return line.roundOff ? Math.round(r.amount) : Math.round(r.amount * 100) / 100;
}

/**
 * Return the resource with its reliever / management-fee amounts recomputed
 * against the live Total CTC. Management fee sees the refreshed reliever, which
 * mirrors the contract rate card ordering (CTC -> reliever -> fee).
 */
export function refreshBillingAddOns<T extends AddOnResource>(resource: T, options: AddOnOptions = {}): T {
  const refreshList = (list: AddOnLine[] | undefined, extraEmployer: AddOnLine[]) =>
    (list ?? []).map((line) =>
      isBillingAddOn(line)
        ? { ...line, amount: liveAddOnAmount(line, resource, extraEmployer, options) }
        : line,
    );

  // Pass 1: relievers (CTC-based).
  const withReliever: T = {
    ...resource,
    benefits: (resource.benefits ?? []).map((l) =>
      isRelieverLine(l) ? { ...l, amount: liveAddOnAmount(l, resource, [], options) } : l,
    ),
    employerContributions: (resource.employerContributions ?? []).map((l) =>
      isRelieverLine(l) ? { ...l, amount: liveAddOnAmount(l, resource, [], options) } : l,
    ),
  };

  const relievers = [
    ...(withReliever.benefits ?? []),
    ...(withReliever.employerContributions ?? []),
  ].filter(isRelieverLine);

  // Pass 2: management fee, which may sit on top of the reliever.
  return {
    ...withReliever,
    benefits: refreshList(withReliever.benefits, relievers).map((l, i) =>
      isRelieverLine(l) ? (withReliever.benefits ?? [])[i] : l,
    ),
    employerContributions: refreshList(withReliever.employerContributions, relievers).map((l, i) =>
      isRelieverLine(l) ? (withReliever.employerContributions ?? [])[i] : l,
    ),
  } as T;
}

export function refreshBillingAddOnsAll<T extends AddOnResource>(resources: T[], options: AddOnOptions = {}): T[] {
  return resources.map((r) => refreshBillingAddOns(r, options));
}

/**
 * Lines billed to the client as our margin — not a cost we pay out.
 * P&L must treat them as revenue, never as employer cost.
 */
export const isBillingMarkupLine = (x: { name?: unknown }) => {
  const n = String(x?.name ?? "");
  // A statutory line may mention Reliever Charges in its wage/formula base.
  // Classify its head, not the ingredients inside parentheses.
  if (/^\s*(?:(?:ER|Employer|PFL)\s+)?(?:E?PF|ESI[C]?|EDLI|ADM)\b/i.test(n)) return false;
  if (isBillingAddOn(x) || /\brelieving[\s_-]*charges?\b/i.test(n)) return true;
  if (/service[\s_-]*(?:fees?|charges?)|billing[\s-]*only|billing\s*rate\s*adjustment|rounding\s*adjustment|\bprofit\b|\bmargin\b|commission/i.test(n)) return true;
  // Agency admin fee, but not statutory EPF/EDLI admin charges.
  return /admin(?:istration|istrative)?[\s_-]*(?:fees?|charges?)/i.test(n) && !/\b(e?pf|edli)\b|0\.5\s*%/i.test(n);
};

/** Commercial amounts already inside billing; retain in profit, never add twice. */
export const billingMarkupOf = (items: { name?: unknown; amount?: unknown }[] | undefined) =>
  Math.round((items ?? []).reduce((s, i) => s + (isBillingMarkupLine(i) ? Number(i.amount) || 0 : 0), 0) * 100) / 100;

/** Management fee lines only — billed margin that the dashboard counts as profit. */
export const managementFeeOf = (items: { name?: unknown; amount?: unknown }[] | undefined) =>
  Math.round((items ?? []).reduce((s, i) => s + (isMgmtFeeLine(i) ? Number(i.amount) || 0 : 0), 0) * 100) / 100;

/** Employer cost excluding billing markup lines. */
export const employerCostOnly = (items: { name?: unknown; amount?: unknown }[] | undefined) =>
  Math.round((items ?? []).reduce((s, i) => s + (isBillingMarkupLine(i) ? 0 : Number(i.amount) || 0), 0) * 100) / 100;

/**
 * Second (CTC-based) pass over a contract line's employer contributions, in
 * rate-card order: CTC-based lines and reliever charges are computed on the
 * core CTC base, then management fee is computed with the fresh reliever
 * amounts added, so formulas like `(total_ctc + reliever_charges) * 0.10`
 * store the same amount the editor shows.
 */
export function applyCtcPass<T extends { name?: unknown; amount?: unknown }>(
  list: T[],
  ctcBase: T[],
  compute: (item: T, base: T[]) => number,
  shouldCompute: (item: T) => boolean,
): T[] {
  const firstPass = list.map((b) =>
    shouldCompute(b) && !isMgmtFeeLine(b) ? { ...b, amount: compute(b, ctcBase) } : b,
  );
  const relievers = firstPass.filter((b) => isRelieverLine(b) && !isMgmtFeeLine(b));
  return firstPass.map((b) =>
    shouldCompute(b) && isMgmtFeeLine(b) ? { ...b, amount: compute(b, [...ctcBase.filter((x) => !isMgmtFeeLine(x)), ...relievers]) } : b,
  );
}

/** Billing add-ons an old snapshot still counted inside total_employer (new ones are flagged and excluded). */
export function legacyAddOnTotal(lines: unknown): number {
  return ((lines ?? []) as { name?: string; amount?: number; billing_add_on?: boolean }[])
    .filter((l) => !l.billing_add_on && isBillingAddOn(l))
    .reduce((s, l) => s + (Number(l.amount) || 0), 0);
}
