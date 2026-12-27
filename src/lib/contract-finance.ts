import { supabase } from "@/integrations/supabase/client";
import { fetchForIds, fetchInChunks, mapPool, runBulk } from "@/lib/supabase-batch";
import { getReference } from "@/lib/reference-data";
import type { PayrollDayBaseLike } from "@/lib/payroll-days";
import { fetchPostingShifts, shiftKey, normShift } from "@/lib/shift-resources";
import { invoiceExtraDutyRate } from "@/lib/invoice-duty-rates";
import { contractMonthlyBilling } from "@/lib/contract-rate-display";
import { isMgmtFeeLine, isRelieverLine } from "@/lib/contract-billing-addons";
import { standardPayItemName } from "@/lib/pay-item-names";
import { roleBillingLines, type BillingLine } from "@/lib/role-billing-compare";
import { invoiceCapPool, invoicePoolStrength } from "@/lib/invoice-present-cap";
import { applyRateRevisionsWith, type RateRevisionRow } from "@/lib/rate-revisions";

/**
 * Contract-level money for the Invoice / Payroll charters.
 *
 * Per contract resource line (unit x designation) we derive two per-head
 * monthly rates:
 *  - `billRate`   -> what the client is charged (wages + employer cost lines)
 *  - `grossRate`  -> the employee's monthly gross (payroll side)
 *
 * The charters pro-rate these by actual paid days (plus overtime days) so the
 * month-till-date invoice and payroll values track attendance exactly. Full
 * statutory computation lives on the per-unit invoice / payroll registers.
 */

export type ResourceRate = {
  designationId: string | null;
  designationName: string;
  quantity: number;
  shiftHours: number;
  /** Divisor rules that turn the monthly value into the invoice's per-duty rate. */
  payrollDayBase: PayrollDayBaseLike | null;
  billingDayBase: PayrollDayBaseLike | null;
  /** Monthly gross = sum of the wage components. Never a stored scalar. */
  grossRate: number;
  /** Contract-level statutory / recurring employee deductions per month. */
  deductionRate: number;
  /** Take-home payroll = gross − deductions. */
  netRate: number;
  /** What the client is billed = gross + employer cost lines. */
  billRate: number;
  invoicePresentCap?: boolean;
  invoiceCapQuantity?: number;
  extraDutyBillRate?: number | null;
  /** Contract role "Invoice day rate" formula (agreed per-duty rate); null = monthly bill ÷ billing days. */
  dayRateFormula?: { expr: string; components: unknown[] } | null;
  /** Role ED rate formula that needs the billing divisor (billing_days): evaluated where the divisor is known. */
  extraDutyFormula?: { expr: string; components: { name?: unknown; amount?: unknown; includeInOt?: unknown }[] } | null;
  /** Lines of the monthly bill (Basic, DA, ER PF…, reliever, fee) — adds up to billRate. */
  billingLines?: BillingLine[];
};

export type UnitFinance = {
  unitId: string;
  contractId: string;
  contractCode: string;
  committed: number;
  monthlyContracted: number;
  monthlyPayroll: number;
  monthlyDeductions: number;
  monthlyNetPayroll: number;
  rates: ResourceRate[];
  byDesignation: Map<string, ResourceRate>;
  /** `${designationId}|8|12` -> rate, for contracts with both duty lengths. */
  byDesignationShift: Map<string, ResourceRate>;
  /** candidate_id -> duty length set on their posting at this unit. */
  postingShift: Map<string, number>;
  /** Weighted average rate, used when an employee's designation is not on the contract. */
  fallback: ResourceRate | null;
};

export type UnitFinanceMap = Map<string, UnitFinance>;

function sumAmounts(list: unknown): number {
  if (!Array.isArray(list)) return 0;
  return list.reduce((s, item) => {
    const amount = Number((item as { amount?: unknown } | null)?.amount);
    return s + (Number.isFinite(amount) ? amount : 0);
  }, 0);
}


/**
 * Contract governing a period, same rule as fetchPeriodContract: an active or
 * expired contract overlapping the period (latest start, active first, newest),
 * else the latest active contract.
 */
export function pickPeriodContract<T extends { status?: unknown; start_date?: unknown; end_date?: unknown; created_at?: unknown }>(
  contracts: T[],
  period?: { start: string; end: string } | null,
): T | null {
  const s = (v: unknown) => String(v ?? "");
  const order = (a: T, b: T) =>
    s(b.start_date).localeCompare(s(a.start_date)) ||
    s(a.status).localeCompare(s(b.status)) ||
    s(b.created_at).localeCompare(s(a.created_at));
  if (period) {
    const overlap = contracts
      .filter((c) => (c.status === "active" || c.status === "expired") && s(c.start_date) <= period.end && (!c.end_date || s(c.end_date) >= period.start))
      .sort(order);
    if (overlap[0]) return overlap[0];
  }
  return contracts.filter((c) => c.status === "active").sort(order)[0] ?? null;
}

type PeriodContractRow = { id: string; unit_id: string | null; contract_code: string | null; status: string; start_date: string | null; end_date: string | null; created_at: string | null };

/**
 * PostgREST filter for the only contracts pickPeriodContract can choose: every
 * active one (the fallback), plus expired ones overlapping [minStart, maxEnd]
 * (a superset of each site's own period — the exact pick still runs in memory).
 */
export function periodContractFilter(periods?: Map<string, { start: string; end: string }>): string {
  const list = periods ? [...periods.values()] : [];
  if (!list.length) return "status.eq.active";
  const minStart = list.map((p) => p.start).sort()[0];
  const maxEnd = list.map((p) => p.end).sort().reverse()[0];
  return `status.eq.active,and(status.eq.expired,or(start_date.is.null,start_date.lte.${maxEnd}),or(end_date.is.null,end_date.gte.${minStart}))`;
}

/**
 * Candidate period contracts for these sites. Many sites: one scan of client
 * contracts already narrowed to active / period-overlapping rows (a few pages)
 * instead of a dozen URL-limited unit-id chunks; few sites: unit-id chunks.
 */
async function fetchCandidateContracts<T extends PeriodContractRow>(ids: string[], periods: Map<string, { start: string; end: string }> | undefined, columns: string, withResources = false): Promise<T[]> {
  const filter = periodContractFilter(periods);
  const base = () => {
    let q = supabase
      .from("client_contracts")
      .select(columns as "*")
      .eq("record_type", "client")
      .in("status", ["active", "expired"])
      .or(filter);
    if (withResources) q = q.limit(1, { referencedTable: "contract_resources" });
    return q;
  };
  return fetchForIds<T>(ids, {
    chunk: (chunk, from, to) => base().in("unit_id", chunk).order("id").range(from, to) as never,
    scan: (from, to) => base().order("id").range(from, to) as never,
    idOf: (row) => row.unit_id,
  });
}

function pickContractsByUnit<T extends PeriodContractRow>(contracts: T[], periods?: Map<string, { start: string; end: string }>): Map<string, T> {
  const byUnit = new Map<string, T[]>();
  for (const c of contracts) {
    if (!c.unit_id) continue;
    const list = byUnit.get(c.unit_id);
    if (list) list.push(c);
    else byUnit.set(c.unit_id, [c]);
  }
  const out = new Map<string, T>();
  for (const [unitId, list] of byUnit) {
    const c = pickPeriodContract(list, periods?.get(unitId) ?? null);
    if (c) out.set(unitId, c);
  }
  return out;
}

/**
 * Just the period contract code per site — what the Payroll register row shows
 * — without loading rate cards. Same rule as fetchUnitFinance: a site appears
 * only when its period contract has at least one contract line.
 */
export async function fetchPeriodContractCodes(
  unitIds: string[],
  periods?: Map<string, { start: string; end: string }>,
): Promise<Map<string, string>> {
  const ids = Array.from(new Set(unitIds.filter(Boolean)));
  const out = new Map<string, string>();
  if (!ids.length) return out;
  type Row = PeriodContractRow & { contract_resources?: { id: string }[] | null };
  const contracts = await fetchCandidateContracts<Row>(ids, periods, "id, unit_id, contract_code, status, start_date, end_date, created_at, contract_resources(id)", true);
  for (const [unitId, c] of pickContractsByUnit(contracts, periods)) {
    if ((c.contract_resources ?? []).length > 0) out.set(unitId, c.contract_code || "—");
  }
  return out;
}

type RateCardRows = { resources: Record<string, unknown>[]; revisions: RateRevisionRow[] };

/**
 * Contract lines (name + amount only) and the rate changes touching the shown window, in one small
 * read (`register_rate_cards`). The full lines with salary structures and every past rate change were
 * ~66 MB for the whole register; this is ~7 MB with the same amounts.
 */
async function fetchRateCards(contractIds: string[], periods?: Map<string, { start: string; end: string }>): Promise<RateCardRows> {
  const list = periods ? [...periods.values()] : [];
  const p_start = list.length ? list.map((p) => p.start).sort()[0]! : null;
  const p_end = list.length ? list.map((p) => p.end).sort().at(-1)! : null;
  const chunks: string[][] = [];
  for (let i = 0; i < contractIds.length; i += 250) chunks.push(contractIds.slice(i, i + 250));
  const parts = await mapPool(chunks, 3, (p_contract_ids) => runBulk(async () => {
    const { data, error } = await supabase.rpc("register_rate_cards" as never, { p_contract_ids, p_start, p_end } as never);
    if (error) throw error;
    return (data ?? { resources: [], revisions: [] }) as unknown as RateCardRows;
  }));
  return { resources: parts.flatMap((p) => p.resources), revisions: parts.flatMap((p) => p.revisions) };
}

export type FetchUnitFinanceOptions = {
  /**
   * Posting duty lengths (candidate_units) only refine per-employee rate picks
   * for a breakdown; site-level money never uses them. Default true.
   */
  postingShifts?: boolean;
  /** Unit codes already on screen (skips re-reading `units`). */
  unitCodes?: Map<string, string | null>;
};

export async function fetchUnitFinance(
  unitIds: string[],
  periods?: Map<string, { start: string; end: string }>,
  options: FetchUnitFinanceOptions = {},
): Promise<UnitFinanceMap> {
  const ids = Array.from(new Set(unitIds.filter(Boolean)));
  const out: UnitFinanceMap = new Map();
  if (!ids.length) return out;

  const contracts = await fetchCandidateContracts<PeriodContractRow>(ids, periods, "id, unit_id, contract_code, status, start_date, end_date, created_at");
  const contractByUnit = new Map<string, { id: string; code: string }>();
  for (const [unitId, c] of pickContractsByUnit(contracts, periods)) contractByUnit.set(unitId, { id: c.id, code: c.contract_code || "—" });
  if (!contractByUnit.size) return out;

  const contractIds = Array.from(contractByUnit.values()).map((c) => c.id);
  const knownCodes = options.unitCodes;
  const [{ resources: rawResources, revisions }, designations, payrollBases, billingBases, postingShifts, units] = await Promise.all([
    fetchRateCards(contractIds, periods),
    getReference<{ id: string; name: string }>("designations"),
    // A failed day-base read leaves the divisor rules unset (as before), never fails the register.
    getReference<Record<string, unknown>>("payrollDayBases").then((data) => ({ data }), () => ({ data: null })),
    // Same failure handling as before: a failed read leaves billing divisors unset.
    getReference<Record<string, unknown>>("billingDayBases").then((data) => ({ data }), () => ({ data: null })),
    options.postingShifts === false ? Promise.resolve(new Map<string, number>()) : fetchPostingShifts(Array.from(contractByUnit.keys())),
    knownCodes && ids.every((id) => knownCodes.has(id))
      ? Promise.resolve(ids.map((id) => ({ id, code: knownCodes.get(id) ?? null })))
      : fetchInChunks<{ id: string; code: string | null }>(ids, (chunk, from, to) =>
          supabase.from("units").select("id, code").in("id", chunk).range(from, to),
        ),
  ]);
  const desigMap = new Map(designations.map((d) => [d.id as string, d.name as string]));

  // The per-duty billing rate the invoice prints is the monthly value divided by
  // the resource's billing-days rule (falling back to its payroll-days rule).
  const toBase = (row: Record<string, unknown>): PayrollDayBaseLike => ({
    method: row.method as PayrollDayBaseLike["method"],
    fixedDays: row.fixed_days == null ? null : Number(row.fixed_days),
    weeklyOffDay: row.weekly_off_day == null ? null : Number(row.weekly_off_day),
    includedWeekdays: Array.isArray(row.included_weekdays)
      ? (row.included_weekdays as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
      : null,
  });
  const baseIndex = (rows: unknown) =>
    new Map<string, PayrollDayBaseLike>(
      (Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []).map((row) => [String(row.id), toBase(row)]),
    );
  const payrollBaseById = baseIndex((payrollBases as { data?: unknown }).data);
  const billingBaseById = baseIndex((billingBases as { data?: unknown }).data);

  const unitByContract = new Map<string, string>();
  for (const [unitId, c] of contractByUnit) unitByContract.set(c.id, unitId);
  // Period rates: day-split approved rate revisions, as invoice/payroll detail apply them.
  const byPeriod = new Map<string, Record<string, unknown>[]>();
  for (const r of rawResources) {
    const p = periods?.get(unitByContract.get(String(r.contract_id)) ?? "");
    const key = p ? `${p.start}|${p.end}` : "";
    byPeriod.set(key, [...(byPeriod.get(key) ?? []), r]);
  }
  const resources: Record<string, unknown>[] = [];
  for (const [key, list] of byPeriod) {
    const [start, end] = key.split("|");
    resources.push(...(key ? applyRateRevisionsWith(list, revisions, start, end) : list));
  }

  const grouped = new Map<string, ResourceRate[]>();
  for (const r of resources) {
    const unitId = unitByContract.get(r.contract_id as string);
    if (!unitId) continue;
    // Wage components are the single source of truth for gross. A stored
    // `gross` scalar can go stale when components are edited, so it is never
    // used: no wages configured means no payroll, only employer cost to bill.
    const grossRate = sumAmounts((r as { components?: unknown }).components);
    const deductionRate = sumAmounts((r as { deductions?: unknown }).deductions);
    const amountLines = (value: unknown): { name?: unknown; amount?: unknown }[] =>
      Array.isArray(value) ? value : [];
    const monthlyBilling = contractMonthlyBilling({
      components: amountLines(r.components),
      benefits: amountLines(r.benefits),
      employerContributions: amountLines(r.employer_contributions),
      roundOffFinal: r.round_off_final === true,
      roundOffTotals: (r.round_off_totals ?? {}) as Record<string, boolean>,
    });
    const rate: ResourceRate = {
      designationId: (r.designation_id as string) ?? null,
      designationName: (r.designation_id ? desigMap.get(r.designation_id as string) : undefined) || "Resource",
      quantity: Number(r.quantity) || 0,
      shiftHours: normShift(Number(Number(r.shift_hours))),
      grossRate: Math.round(grossRate * 100) / 100,
      deductionRate: Math.round(deductionRate * 100) / 100,
      netRate: Math.round(Math.max(0, grossRate - deductionRate) * 100) / 100,
      billRate: monthlyBilling,
      invoicePresentCap: r.invoice_present_cap === true,
      extraDutyBillRate: invoiceExtraDutyRate(Array.isArray(r.components) ? r.components : [], {
        monthlyBilling,
        edRateFormula: (r.invoice_ed_rate_formula as string | null | undefined) ?? null,
        edFormulaFirst: (r as { invoice_ed_formula_first?: boolean }).invoice_ed_formula_first === true,
        // Contract "custom per-hour" Extra Duty bills (ED wage + ESIC) per hour.
        hourlyEd: r.ot_basis === "hourly"
          ? { rate: r.ot_hourly_rate as number | null, esic: r.ot_hourly_esic as number | null, shiftHours: Number(r.shift_hours) || 8 }
          : null,
      }),
      extraDutyFormula: (r.ot_basis !== "hourly" || (r as { invoice_ed_formula_first?: boolean }).invoice_ed_formula_first === true) && /\bbilling_days\b/.test(String(r.invoice_ed_rate_formula ?? ""))
        ? { expr: String(r.invoice_ed_rate_formula), components: Array.isArray(r.components) ? r.components : [] }
        : null,
      dayRateFormula: String(r.invoice_day_rate_formula ?? "").trim()
        ? { expr: String(r.invoice_day_rate_formula), components: Array.isArray(r.components) ? r.components : [] }
        : null,
      payrollDayBase: r.payroll_day_base_id ? payrollBaseById.get(String(r.payroll_day_base_id)) ?? null : null,
      billingDayBase: r.billing_day_base_id ? billingBaseById.get(String(r.billing_day_base_id)) ?? null : null,
      billingLines: roleBillingLines(
        {
          components: amountLines(r.components),
          benefits: amountLines(r.benefits),
          employerContributions: amountLines(r.employer_contributions),
        },
        monthlyBilling,
        { isReliever: isRelieverLine, isFee: isMgmtFeeLine, nameOf: standardPayItemName },
      ),
    };
    const arr = grouped.get(unitId) ?? [];
    arr.push(rate);
    grouped.set(unitId, arr);
  }

  for (const [unitId, rates] of grouped) {
    const contract = contractByUnit.get(unitId);
    if (!contract) continue;
    const strengths = invoicePoolStrength(rates);
    for (const rate of rates) rate.invoiceCapQuantity = strengths.get(invoiceCapPool("", rate)) ?? 0;
    const committed = rates.reduce((s, r) => s + r.quantity, 0);
    const monthlyContracted = rates.reduce((s, r) => s + r.quantity * r.billRate, 0);
    const monthlyPayroll = rates.reduce((s, r) => s + r.quantity * r.grossRate, 0);
    const monthlyDeductions = rates.reduce((s, r) => s + r.quantity * r.deductionRate, 0);
    const byDesignation = new Map<string, ResourceRate>();
    const byDesignationShift = new Map<string, ResourceRate>();
    for (const r of rates) {
      if (!r.designationId) continue;
      if (!byDesignation.has(r.designationId)) byDesignation.set(r.designationId, r);
      byDesignationShift.set(shiftKey(r.designationId, r.shiftHours), r);
    }
    const postingShift = new Map<string, number>();
    for (const [k, v] of postingShifts) {
      const [u, cid] = k.split("|");
      if (u === unitId) postingShift.set(cid, v);
    }
    const fallback: ResourceRate | null = rates.length
      ? {
          designationId: null,
          designationName: "Blended",
          quantity: committed,
          shiftHours: rates[0].shiftHours,
          grossRate: committed > 0 ? monthlyPayroll / committed : rates[0].grossRate,
          deductionRate: committed > 0 ? monthlyDeductions / committed : rates[0].deductionRate,
          netRate:
            committed > 0
              ? Math.max(0, (monthlyPayroll - monthlyDeductions) / committed)
              : rates[0].netRate,
          billRate: committed > 0 ? monthlyContracted / committed : rates[0].billRate,
          extraDutyBillRate: rates[0].extraDutyBillRate,
          dayRateFormula: null,
          extraDutyFormula: rates[0].extraDutyFormula,
          payrollDayBase: rates[0].payrollDayBase,
          billingDayBase: rates[0].billingDayBase,
        }
      : null;

    out.set(unitId, {
      unitId,
      contractId: contract.id,
      contractCode: contract.code,
      committed,
      monthlyContracted: Math.round(monthlyContracted * 100) / 100,
      monthlyPayroll: Math.round(monthlyPayroll * 100) / 100,
      monthlyDeductions: Math.round(monthlyDeductions * 100) / 100,
      monthlyNetPayroll: Math.round(Math.max(0, monthlyPayroll - monthlyDeductions) * 100) / 100,
      rates: rates.sort((a, b) => a.designationName.localeCompare(b.designationName)),
      byDesignation,
      byDesignationShift,
      postingShift,
      fallback,
    });
  }


  return out;
}

function hasPeriods(periods?: Map<string, { start: string; end: string }>): boolean {
  return !!periods && periods.size > 0;
}

export function rateFor(
  finance: UnitFinance | undefined,
  designationId: string | null,
  candidateId?: string | null,
  lineShift?: number | null,
): ResourceRate | null {
  if (!finance) return null;
  if (designationId && lineShift) {
    const own = finance.byDesignationShift.get(shiftKey(designationId, lineShift));
    if (own) return own;
  }
  if (designationId && candidateId) {
    const shift = finance.postingShift.get(candidateId);
    const byShift = shift ? finance.byDesignationShift.get(shiftKey(designationId, shift)) : undefined;
    if (byShift) return byShift;
  }
  if (designationId) {
    const exact = finance.byDesignation.get(designationId);
    if (exact) return exact;
  }
  return finance.fallback;
}

export function fmtMoney(n: number): string {
  // Exact to the paisa (owner 20-Dec: nothing is rounded unless chosen).
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtMoneyCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${Math.round(n)}`;
}
