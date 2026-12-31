import { countsAtThisSite } from "@/lib/ledger-site";
import { dutyLimitFor } from "@/lib/duty-limit";
import { applyClientFinalOt, clientFinalOtFor, type OtEntry } from "@/lib/client-final-ot";
import { applyWeeklyOffTopUp, codesWithPhValue, notCountedByLine, type TopUpCode, type TopUpEntry } from "./weekly-off-top-up";
import { checkedQueryData } from "@/lib/finance-source";
import { isPayrollReconciliationItem } from "@/lib/payroll-reconciliation";
/**
 * Invoice engine: the exact per-site invoice calculation used by the invoice
 * detail page, split into (1) loading the site's period data and (2) a pure,
 * synchronous computation. The dashboard loads many sites in bulk and runs the
 * SAME computation, so the dashboard invoice figure can never drift from the
 * invoice page again.
 */
import { allocateInvoicePresent, invoiceCapPool, invoicePresentLimit, invoicePoolStrength } from "@/lib/invoice-present-cap";
import { resolveContractDesignation } from "@/lib/designation-match";
import { mergePayItems } from "@/lib/pay-item-names";
import { roundDutyDays } from "@/lib/duty-days";
import { isFieldOfficerDesignationName } from "@/lib/attendance";
import { fetchPeriodContract } from "@/lib/period-contract";
import { fetchAttendedCandidateIds } from "@/lib/period-roster";
import { dropDaysAfterLeaving } from "@/lib/attendance-roster-eligibility";
import { supabase } from "@/integrations/supabase/client";
import { getReference, type ReferenceName } from "@/lib/reference-data";
import {
  applyEpfBreakdownToWageComputation,
  applyEmployeeAdditions,
  applyLwfToWageComputation,
  applyPtToWageComputation,
  computeAttendanceTotals,
  computeWages,
  resolvePtAmount,
  type AttendanceCodeLike,
  type AttendanceEntryLike,
  type ContractResourceLike,
  type PincodeRangeLike,
  type PtSlabLike,
  normalizeOtEsi,
  lwfPeriodMonth,
  roundGrossRupees,
} from "@/lib/payroll-calc";
import { resolveLwf, type LwfRow } from "@/lib/lwf-lookup";
import { exactDayRateFor, invoiceDayFormulaRate, invoiceExtraDutyHours, invoiceExtraDutyRate, invoiceDutyBillingLines, restateBillingLinesUnit, wholeExtraDutyDays, type ExtraDutyOrigin, doubleShiftDays, DOUBLE_SHIFT_LINE_KIND, splitInvoiceDuties } from "@/lib/invoice-duty-rates";
import { fetchAttendanceEntriesForPeriod, fetchExtraDutyOrigins, withExtraDutyOrigins, type AttendanceEntryFetchRow } from "@/lib/attendance-fetch";
import { normShift, shiftKey, isDutyHours } from "@/lib/shift-resources";
import { applyRateRevisionsWith, fetchRevisions, rateSegmentsWith, type RateRevisionRow } from "@/lib/rate-revisions";
import { formulaMasterIds, hydrateFormulasWith, type FormulaMaster } from "@/lib/contract-hydrate";
import { refreshBillingAddOns } from "@/lib/contract-billing-addons";
import { resolvePayrollDayCount } from "@/lib/payroll-days";
import { clientHolidaysFromRows, enabledPublicHolidaysFromRows, holidayMapForDates, type ClientHoliday, type PublicHoliday } from "@/lib/public-holidays";
import { doubleShift2xApplies, isSplit, totalsForPart, type InvoiceSplit } from "@/lib/invoice-split";
import { contractMonthlyBilling } from "@/lib/contract-rate-display";

export type InvoiceBillingMode = "man_days" | "man_hours" | "man_months" | "lumpsum";
type Row = Record<string, unknown>;
type DayBase = NonNullable<ContractResourceLike["payrollDayBase"]>;
type PdbMethod = "actual_days" | "fixed_days" | "actual_minus_weekly_off" | "custom_weekdays" | "fixed_annual_average" | "actual_minus_days";

export type InvoiceCandidate = {
  id: string;
  employee_code: string | null;
  full_name: string | null;
  designation_id: string | null;
  gender?: string | null;
  is_disabled?: boolean | null;
  preferred_joining_date?: string | null;
  is_enabled?: boolean | null;
  status?: string | null;
  offboarded_at?: string | null;
};
export const INVOICE_CANDIDATE_COLS = "id, employee_code, full_name, designation_id, gender, is_disabled, preferred_joining_date, is_enabled, status, offboarded_at";

export type InvoiceUnitPh = {
  enabled: boolean;
  multiplier: number;
  excluded: string[];
  excludedDays: string[];
  dayValue: number | null;
};

export type RawAddition = { candidate_id: string; addition_type_id?: string | null; addition_name: string; calculation_type: string; amount: number | string; installments: number; entry_mode?: string | null; days?: number | string | null; include_in_total_days?: boolean | null; affects_days_for?: string[] | null; repeat_monthly?: boolean | null; prorate_by_days?: boolean | null; counts_for_pf?: boolean | null; counts_for_esi?: boolean | null; formula_expression?: string | null; per_day_amount?: number | string | null; addition_date?: string | null; end_date?: string | null; unit_id?: string | null; status?: string | null; source_kind?: string | null };
export type RawDeduction = { candidate_id: string; deduction_name: string; calculation_type: string; amount: number | string; installments: number; entry_mode?: string | null; days?: number | string | null; include_in_total_days?: boolean | null; affects_days_for?: string[] | null; deduction_date?: string | null; unit_id?: string | null; status?: string | null; source_kind?: string | null };

export const ADDITION_COLS = "unit_id, candidate_id, addition_type_id, addition_name, calculation_type, amount, installments, status, entry_mode, days, include_in_total_days, affects_days_for, repeat_monthly, prorate_by_days, counts_for_pf, counts_for_esi, formula_expression, per_day_amount, source_kind";
export const DEDUCTION_COLS = "candidate_id, deduction_name, calculation_type, amount, installments, status, entry_mode, days, include_in_total_days, affects_days_for, source_kind";
export const RESOURCE_COLS = "id, designation_id, quantity, components, benefits, deductions, employer_contributions, payroll_day_base_id, billing_day_base_id, invoice_present_cap, shift_hours, ot_multiplier, ot_basis, ot_formula, ot_esi, ot_hourly_rate, ot_hourly_esic, round_off_final, round_off_totals, invoice_ed_rate_formula, invoice_ed_per_hour, invoice_ed_label, invoice_day_rate_formula, billing_wo_paid, salary_wo_paid";

/** Everything one site's invoice needs for one period. */
export type InvoiceUnitData = {
  unitId: string;
  start: string;
  end: string;
  unitCode: string | null;
  customerName: string | null;
  epfCapEnabled: boolean;
  ptState: string | null;
  ptPincode: string | null;
  unitPh: InvoiceUnitPh | null;
  woAsPresent: boolean;
  exactDayRate: boolean;
  /** Period contract "bill every whole Extra Duty day at the day rate" (part-day hours stay hourly). */
  wholeEdAtDayRate?: boolean;
  primary: InvoiceCandidate[];
  links: { candidate_id: string; shift_hours?: number | null }[];
  secondary: InvoiceCandidate[];
  /** Attended, not on the current roster (left / switched off since): days count up to the leaving date. */
  leavers: InvoiceCandidate[];
  entries: AttendanceEntryFetchRow[];
  periodContract: Row | null;
  billingMode: InvoiceBillingMode;
  /** Raw contract_resources rows of the period contract. */
  resources: Row[];
  revisions: RateRevisionRow[] | null;
  additions: RawAddition[];
  deductions: RawDeduction[];
};

/** Reference data shared by every site. */
export type InvoiceGlobals = {
  codes: AttendanceCodeLike[];
  pdbs: Row[];
  bdbs: Row[];
  designationNames: Map<string, string>;
  masters: Map<string, FormulaMaster>;
  publicHolidays: PublicHoliday[];
  /** Client / site dated holidays (client_holidays); missing = none. */
  clientHolidays?: ClientHoliday[];
  phTypeIds: Set<string>;
  ptSlabs: PtSlabLike[];
  pincodeRanges: PincodeRangeLike[];
  lwfRows: LwfRow[];
};

// Ledger names for one-off additions/deductions are stored as
// "<code> - <name> - <date>". Only the middle "<name>" segment is user-facing.
function cleanLedgerName(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const parts = s.split(/\s+-\s+/);
  if (parts.length >= 3) return parts[1].trim() || s;
  return s;
}

export function invoicePeriodDates(start: string, end: string): string[] {
  const out: string[] = [];
  const [ys, ms, ds] = start.split("-").map(Number);
  const [ye, me, de] = end.split("-").map(Number);
  const cursor = new Date(ys, ms - 1, ds);
  const stop = new Date(ye, me - 1, de);
  while (cursor <= stop) {
    const y = cursor.getFullYear();
    const m = String(cursor.getMonth() + 1).padStart(2, "0");
    const d = String(cursor.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

export function billingModeFromCode(code: string | null | undefined): InvoiceBillingMode {
  return code === "man_hours" || code === "man_months" || code === "lumpsum" ? code : "man_days";
}

export function unitPhFromRow(row: { ph_enabled?: boolean | null; ph_multiplier?: number | null; ph_day_value?: number | string | null; ph_excluded_candidate_ids?: string[] | null; ph_excluded_days?: string[] | null } | null): InvoiceUnitPh {
  const dv = row?.ph_day_value;
  return {
    enabled: Boolean(row?.ph_enabled),
    multiplier: Number(row?.ph_multiplier ?? 1) || 1,
    excluded: (row?.ph_excluded_candidate_ids ?? []).map(String),
    excludedDays: (row?.ph_excluded_days ?? []).map(String),
    // PH off for this client → PH marks count 0 days.
    dayValue: !row?.ph_enabled ? 0 : dv == null || Number.isNaN(Number(dv)) ? null : Number(dv),
  };
}

const toBase = (p: Row): DayBase => ({
  method: p.method as PdbMethod,
  fixedDays: p.fixed_days == null ? null : Number(p.fixed_days),
  weeklyOffDay: p.weekly_off_day == null ? null : Number(p.weekly_off_day),
  includedWeekdays: Array.isArray(p.included_weekdays)
    ? (p.included_weekdays as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
    : null,
});

/**
 * Pure invoice computation for one site and period — the invoice page's
 * line build (roster, attendance, PH, additions, rate windows, Present cap).
 */
export function computeInvoiceUnit(src: InvoiceUnitData, g: InvoiceGlobals) {
  const { unitId, start, end } = src;
  const periodDates = invoicePeriodDates(start, end);
  const unitPh = src.unitPh;
  const phConfig = (() => {
    if (!unitPh?.enabled) return null;
    const map = holidayMapForDates(periodDates, g.publicHolidays, g.clientHolidays, unitId);
    if (map.size === 0) return null;
    return { dates: Array.from(map.keys()), multiplier: unitPh.multiplier };
  })();
  const woAsPresent = src.woAsPresent;
  const epfCapEnabled = src.epfCapEnabled;
  const ptState = src.ptState;
  const ptPincode = src.ptPincode;
  const ptSlabs = g.ptSlabs;
  const pincodeRanges = g.pincodeRanges;
  const lwfRows = g.lwfRows;

  const roster: InvoiceCandidate[] = Array.from(
    new Map([...src.primary, ...src.secondary].map((c) => [c.id, c])).values(),
  );
  {
    const have = new Set(roster.map((c) => c.id));
    roster.push(...src.leavers.filter((c) => !have.has(c.id)));
  }
  const links = src.links;
  const desigMap = g.designationNames;
  const designationIds = Array.from(new Set(roster.map((c) => c.designation_id).filter(Boolean))) as string[];
  void designationIds;

  // Someone who left is billed for the days up to the leaving date, not after it.
  const entries = dropDaysAfterLeaving(src.entries.map((e) => ({ ...e })) as Array<AttendanceEntryFetchRow>, roster);
  const codes = g.codes;
  const periodContract = src.periodContract;
  const contractId = periodContract ? (periodContract.id as string | undefined) : undefined;
  const billingMode = src.billingMode;

  let resources: Row[] = [];
  let rawSegments = new Map<string, { from: string; to: string; values: Row }[]>();
  if (contractId) {
    resources = src.resources;
    rawSegments = rateSegmentsWith(resources, src.revisions, start, end);
    resources = applyRateRevisionsWith(resources, src.revisions, start, end);
  }

  // Per-employee Additions & Deductions in the invoice window (same as payroll).
  const candidateIds = roster.map((c) => c.id);
  type PerEmpItem = { name: string; amount: number; prorate?: boolean; countsForPf?: boolean; countsForEsi?: boolean; formula?: string | null; inputs?: { amount?: number; days?: number; per_day?: number } };
  type DayAdj = { pDays: number; otDays: number; phDays: number; otherPaidDays: number; tDays: number };
  const additionsByCandidate = new Map<string, PerEmpItem[]>();
  const deductionsByCandidate = new Map<string, PerEmpItem[]>();
  const dayAdjustmentByCandidate = new Map<string, DayAdj>();
  const phDisplayCountByCandidate = new Map<string, number>();
  const phCashByCandidate = new Map<string, number>();
  if (candidateIds.length > 0) {
    const phTypeIds = g.phTypeIds;
    const applyDayAdj = (cid: string, dayDelta: number, buckets: string[] | null | undefined, sign: 1 | -1) => {
      if (!dayDelta) return;
      const prev = dayAdjustmentByCandidate.get(cid) ?? { pDays: 0, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: 0 };
      const list = (buckets ?? []).filter(Boolean);
      if (list.length === 0) list.push("present");
      for (const b of list) {
        if (b === "present" || b === "worked") prev.pDays += sign * dayDelta;
        else if (b === "ot") prev.otDays += sign * dayDelta;
        else if (b === "ph") prev.phDays += sign * dayDelta;
        else prev.otherPaidDays += sign * dayDelta;
      }
      // Only P / ED / PH buckets add to total PAID days.
      const paidBuckets = list.filter((b) => b === "present" || b === "worked" || b === "ot" || b === "ph").length;
      prev.tDays += sign * dayDelta * paidBuckets;
      dayAdjustmentByCandidate.set(cid, prev);
    };
    const SYSTEM_COMPUTED_BUCKETS = new Set(["ph", "ot"]);
    const isSystemComputedDayAdj = (entryMode: string | null | undefined, includeInTotal: boolean | null | undefined, buckets: string[] | null | undefined) =>
      entryMode === "days_x_per_day"
      && !!includeInTotal
      && Array.isArray(buckets)
      && buckets.length > 0
      && buckets.every((b) => SYSTEM_COMPUTED_BUCKETS.has(b));

    // Same rule as payroll: an addition with no site counts only where the person is based.
    const homeHere = new Set(src.primary.map((c) => String(c.id)));
    for (const a of src.additions) {
      if (isPayrollReconciliationItem(a)) continue;
      if (!countsAtThisSite(a, homeHere)) continue;
      const inst = Math.max(1, Number(a.installments) || 1);
      const amt = (Number(a.amount) || 0) / inst;
      const isPhType = !!(a.addition_type_id && phTypeIds.has(String(a.addition_type_id)));
      if (isPhType) {
        phCashByCandidate.set(a.candidate_id, (phCashByCandidate.get(a.candidate_id) ?? 0) + amt);
        const phDelta = Math.max(1, Number(a.days) || 1);
        phDisplayCountByCandidate.set(a.candidate_id, (phDisplayCountByCandidate.get(a.candidate_id) ?? 0) + phDelta);
        continue;
      }
      const isDayAdj = isSystemComputedDayAdj(a.entry_mode, a.include_in_total_days, a.affects_days_for);
      if (!isDayAdj) {
        const arr = additionsByCandidate.get(a.candidate_id) ?? [];
        arr.push({
          name: cleanLedgerName(a.addition_name),
          amount: Math.round((a.repeat_monthly ? Number(a.amount) || 0 : amt) * 100) / 100,
          prorate: !!a.prorate_by_days,
          countsForPf: !!a.counts_for_pf,
          countsForEsi: a.counts_for_esi !== false,
          formula: a.formula_expression ?? null,
          inputs: { amount: Number(a.amount) || 0, days: Number(a.days) || 0, per_day: Number(a.per_day_amount) || 0 },
        });
        additionsByCandidate.set(a.candidate_id, arr);
      }
      if (a.entry_mode === "days_x_per_day" && a.include_in_total_days) {
        applyDayAdj(a.candidate_id, Number(a.days) || 0, a.affects_days_for, +1);
      }
    }
    for (const d of src.deductions) {
      if (isPayrollReconciliationItem(d)) continue;
      const inst = Math.max(1, Number(d.installments) || 1);
      const amt = (Number(d.amount) || 0) / inst;
      const isDayAdj = isSystemComputedDayAdj(d.entry_mode, d.include_in_total_days, d.affects_days_for);
      if (!isDayAdj) {
        const arr = deductionsByCandidate.get(d.candidate_id) ?? [];
        arr.push({ name: cleanLedgerName(d.deduction_name), amount: Math.round(amt * 100) / 100 });
        deductionsByCandidate.set(d.candidate_id, arr);
      }
      if (d.entry_mode === "days_x_per_day" && d.include_in_total_days) {
        applyDayAdj(d.candidate_id, Number(d.days) || 0, d.affects_days_for, -1);
      }
    }
  }

  // Entries missing a designation roll into the candidate's primary designation.
  const primaryDesigByCandidate = new Map(roster.map((c) => [c.id, c.designation_id ?? null] as const));
  for (const e of entries) {
    if (!e.designation_id) {
      const primary = primaryDesigByCandidate.get(e.candidate_id) ?? null;
      if (primary) e.designation_id = primary;
    }
  }

  // "Fixed 26 — Sunday top-up" (billing days choice): same credits as payroll's calculation.
  let notCountedLine = new Map<string, { days: number; dates: string[] }>();
  {
    const topped = applyWeeklyOffTopUp(entries as unknown as TopUpEntry[], {
      periodDates,
      codes: codesWithPhValue(codes as TopUpCode[], unitPh ? unitPh.dayValue : null),
      resources: resources as Record<string, unknown>[],
      dayBases: g.bdbs as Record<string, unknown>[],
      dayBaseColumn: "billing_day_base_id",
      // Contract switch "Main invoice = days × deployment, rest OT" (owner 23-Dec, L&T).
      mainFillsPosts: periodContract?.invoice_main_fills_posts === true,
      // …on every billing days choice for periods starting on/after this date (owner 25-Dec).
      anyBillingDays: typeof periodContract?.invoice_main_fills_from === "string" && periodDates[0] >= periodContract.invoice_main_fills_from.slice(0, 10),
      dutiesPerPost: dutyLimitFor(periodContract?.invoice_duty_limit, periodDates.length),
    });
    if (topped.changed) entries.splice(0, entries.length, ...(topped.entries as unknown as typeof entries));
    notCountedLine = notCountedByLine(topped.notCounted);
  }

  // The client's final OT count for this period (contract data): invoice only, attendance and pay stay as saved.
  const clientOtFinal = clientFinalOtFor(periodContract?.invoice_client_ot, periodDates[0]);
  let clientOt: { duties: number; ours: number; source: string | null } | null = null;
  if (clientOtFinal) {
    const adj = applyClientFinalOt(entries as unknown as OtEntry[], clientOtFinal.duties);
    if (adj.changed) entries.splice(0, entries.length, ...(adj.entries as unknown as typeof entries));
    clientOt = { ...clientOtFinal, ours: adj.ours };
  }

  const pdbMap = new Map<string, DayBase>(g.pdbs.map((p) => [String(p.id), toBase(p)]));
  const bdbMap = new Map<string, DayBase>(g.bdbs.map((p) => [String(p.id), toBase(p)]));
  const billingDayBaseByDesignation = new Map<string, DayBase>();
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    const bid = r.billing_day_base_id ? String(r.billing_day_base_id) : "";
    if (!did || !bid) continue;
    const base = bdbMap.get(bid);
    if (base) billingDayBaseByDesignation.set(did, base);
  }
  const dayBases = g.pdbs.map((p) => ({ id: String(p.id), ...toBase(p) }));

  const toResourceLike = (r: Row, did: string): ContractResourceLike => ({
    designationId: did,
    components: Array.isArray(r.components)
      ? (r.components as Row[]).map((c) => ({
          ...c,
          name: String(c.name ?? ""),
          amount: Number(c.amount) || 0,
          allowanceId: (c.allowanceId as string | null | undefined) ?? null,
          includeInOt: c.includeInOt as boolean | null | undefined,
          formulaMode: (c.formulaMode as string | null | undefined) ?? null,
          formulaExpression: (c.formulaExpression as string | null | undefined) ?? null,
          formulaVersion: (c.formulaVersion as number | null | undefined) ?? null,
        }))
      : [],
    benefits: Array.isArray(r.benefits) ? (r.benefits as { name: string; amount: number }[]) : [],
    deductions: Array.isArray(r.deductions) ? (r.deductions as { name: string; amount: number }[]) : [],
    employerContributions: Array.isArray(r.employer_contributions) ? (r.employer_contributions as { name: string; amount: number }[]) : [],
    otMultiplier: Number(r.ot_multiplier ?? 1) || 1,
    otBasis: (r.ot_basis ?? "components") as "components" | "gross" | "earned_gross" | "formula" | "hourly",
    otFormula: (r.ot_formula as string | null | undefined) ?? null,
    otHourlyRate: (r.ot_hourly_rate as number | null | undefined) ?? null,
    otHourlyEsic: (r.ot_hourly_esic as number | null | undefined) ?? null,
    invoiceEdRateFormula: (r.invoice_ed_rate_formula as string | null | undefined) ?? null,
    invoiceEdFormulaFirst: r.invoice_ed_formula_first === true,
    invoiceEdPerHour: r.invoice_ed_per_hour === true,
    invoiceDayRateFormula: (r.invoice_day_rate_formula as string | null | undefined) ?? null,
    invoiceEdLabel: (r.invoice_ed_label as string | null | undefined) ?? null,
    otShiftHours: normShift(Number(r.shift_hours)),
    otEsi: normalizeOtEsi(r.ot_esi),
    ...(r.billing_wo_paid === true ? { weeklyOffPaid: true } : {}),
    roundOffFinal: r.round_off_final === true,
    roundOffTotals: (r.round_off_totals ?? {}) as Record<string, boolean>,
    payrollDayBase: r.payroll_day_base_id ? pdbMap.get(String(r.payroll_day_base_id)) ?? null : null,
  }) as ContractResourceLike;
  const hydrate = (list: ContractResourceLike[]) =>
    // days_in_month / working_days in add-on formulas follow this invoice period, not today.
    hydrateFormulasWith(list as never[], g.masters).map((x) => refreshBillingAddOns(x as ContractResourceLike, { daysInMonth: periodDates.length }));

  const resourceByDesignation = new Map<string, ContractResourceLike>();
  const resourceByShiftKey = new Map<string, ContractResourceLike>();
  const shiftKeysOrdered: string[] = [];
  const shiftsByDesignation = new Map<string, Set<number>>();
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    if (!did) continue;
    const sk = shiftKey(did, r.shift_hours as number | null | undefined);
    const set = shiftsByDesignation.get(did) ?? new Set<number>();
    set.add(normShift(r.shift_hours as number | null | undefined));
    shiftsByDesignation.set(did, set);
    shiftKeysOrdered.push(sk);
    resourceByShiftKey.set(sk, toResourceLike(r, did));
    if (!resourceByDesignation.has(did)) resourceByDesignation.set(did, resourceByShiftKey.get(sk)!);
  }
  const uniqueShiftKeys = Array.from(new Set(shiftKeysOrdered));
  const hydratedList = hydrate(uniqueShiftKeys.map((k) => resourceByShiftKey.get(k)!));
  resourceByDesignation.clear();
  hydratedList.forEach((r, i) => {
    resourceByShiftKey.set(uniqueShiftKeys[i], r);
    if (!resourceByDesignation.has(r.designationId)) resourceByDesignation.set(r.designationId, r);
  });
  // Rate revised inside the period: each date window bills at its own rate.
  type RateWindow = { from: string; to: string; resource: ContractResourceLike; billingBase: DayBase | null };
  const rateWindowsByShiftKey = new Map<string, RateWindow[]>();
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    const segs = rawSegments.get(String(r.id));
    if (!did || !segs) continue;
    // Each window carries its own Extra Duty settings (rate-revisions `copyDatedOt`: dated, else the role's), as payroll pays.
    const likes = hydrate(segs.map((sg) => toResourceLike({ ...r, ...sg.values }, did)));
    rateWindowsByShiftKey.set(shiftKey(did, r.shift_hours as number | null | undefined), segs.map((sg, i) => {
      // Billing days can change with the rate: each window divides by its own days.
      const bid = ({ ...r, ...sg.values } as Row).billing_day_base_id;
      return { from: sg.from, to: sg.to, resource: likes[i], billingBase: bid ? bdbMap.get(String(bid)) ?? null : null };
    }));
  }
  const shiftForDesignationDefault = new Map<string, number>();
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    if (did && !shiftForDesignationDefault.has(did)) shiftForDesignationDefault.set(did, normShift(r.shift_hours as number | null | undefined));
  }
  const postingShift = new Map<string, number>();
  for (const l of links) {
    if (l.shift_hours != null) postingShift.set(l.candidate_id, normShift(l.shift_hours));
  }
  const billingBaseByShiftKey = new Map<string, DayBase>();
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    const bid = r.billing_day_base_id ? String(r.billing_day_base_id) : "";
    const base = bid ? bdbMap.get(bid) : undefined;
    if (did && base) billingBaseByShiftKey.set(shiftKey(did, r.shift_hours as number | null | undefined), base);
  }
  /** Pick the contract line for this guard: posting shift first, else the designation default. */
  const lineFor = (cid: string, rawDid: string, lineShift?: number) => {
    const did = resolveContractDesignation(rawDid, resourceByDesignation.keys(), (id) => desigMap.get(id));
    const offered = shiftsByDesignation.get(did);
    const wanted = isDutyHours(Number(lineShift)) ? lineShift : postingShift.get(cid);
    const shift = wanted && offered?.has(wanted) ? wanted : (shiftForDesignationDefault.get(did) ?? 8);
    const sk = shiftKey(did, shift);
    return {
      shift,
      resource: resourceByShiftKey.get(sk) ?? resourceByDesignation.get(did),
      billingBase: billingBaseByShiftKey.get(sk) ?? null,
      invoicePresentCap: resources.find((r) => shiftKey(String(r.designation_id ?? ""), r.shift_hours as number | null | undefined) === sk)?.invoice_present_cap === true,
      contractDesignationId: did,
    };
  };

  // Field Officers are non-billable at client sites; only FO-designation lines are left off.
  const isFoDesig = (id: string | null | undefined) => isFieldOfficerDesignationName((id && desigMap.get(id)) || "");
  const isFoHome = unitId === "92541381-14d3-4be6-ae8c-078b79c2e0f1";
  const rosterById = new Map(roster.map((c) => [c.id, c]));
  const pairKey = (cid: string, did: string | null, sh = 0) => `${cid}|${did ?? "__none__"}|${sh}`;
  const entryShift = (e: unknown) => Number((e as { shift_hours?: number | null }).shift_hours) || 0;
  // Regular vs reliever is decided by the attendance line itself.
  const entryReliever = (e: unknown) => Boolean((e as { is_reliever?: boolean | null }).is_reliever);
  const lineKey = (cid: string, did: string | null, sh: number, rel: boolean) => `${pairKey(cid, did, sh)}|${rel ? "R" : "N"}`;
  const pairs = new Map<string, { candidateId: string; designationId: string | null; shift: number; reliever: boolean }>();

  for (const c of rosterById.values()) {
    if (!isFoHome && isFoDesig(c.designation_id)) continue;
    const sh = postingShift.get(c.id) ?? 0;
    const k = lineKey(c.id, c.designation_id ?? null, sh, false);
    pairs.set(k, { candidateId: c.id, designationId: c.designation_id ?? null, shift: sh, reliever: false });
  }
  const entryCountByLine = new Map<string, number>();
  for (const e of entries) {
    if (!rosterById.has(e.candidate_id)) continue;
    if (!isFoHome && isFoDesig(e.designation_id ?? rosterById.get(e.candidate_id)?.designation_id)) continue;
    const rel = entryReliever(e);
    const k = lineKey(e.candidate_id, e.designation_id, entryShift(e), rel);
    entryCountByLine.set(k, (entryCountByLine.get(k) ?? 0) + 1);
    if (!pairs.has(k)) pairs.set(k, { candidateId: e.candidate_id, designationId: e.designation_id, shift: entryShift(e), reliever: rel });
  }
  // One regular line per person carries PH credit and day adjustments.
  const mainLineByCandidate = new Map<string, string>();
  for (const [k, p] of pairs) {
    if (p.reliever) continue;
    const c = rosterById.get(p.candidateId)!;
    const cur = mainLineByCandidate.get(p.candidateId);
    const score = (key: string, pp: typeof p) =>
      (entryCountByLine.get(key) ?? 0) * 2 + ((c.designation_id ?? null) === pp.designationId ? 1 : 0);
    if (!cur || score(k, p) > score(cur, pairs.get(cur)!)) mainLineByCandidate.set(p.candidateId, k);
  }

  // Entries grouped per line once (the page filtered the full list per row).
  const entriesByLine = new Map<string, AttendanceEntryFetchRow[]>();
  for (const e of entries) {
    const k = lineKey(e.candidate_id, e.designation_id ?? null, entryShift(e), entryReliever(e));
    const list = entriesByLine.get(k);
    if (list) list.push(e);
    else entriesByLine.set(k, [e]);
  }

  function buildRow(
    pk: string,
    p: { candidateId: string; designationId: string | null; shift: number; reliever: boolean },
    rateWindow: { from: string; to: string; resource: ContractResourceLike; billingBase: DayBase | null; last: boolean } | null,
  ) {
    const c = rosterById.get(p.candidateId)!;
    const did = p.designationId ? String(p.designationId) : "";
    const inWindow = (d: string) => !rateWindow || (d >= rateWindow.from && d <= rateWindow.to);
    const designationName = (p.designationId && desigMap.get(p.designationId)) || "—";
    const lineEntries = (entriesByLine.get(lineKey(p.candidateId, p.designationId, p.shift, p.reliever)) ?? []).filter(
      (e) => inWindow(String(e.entry_date).slice(0, 10)),
    );
    const isPrimary = !p.reliever && mainLineByCandidate.get(p.candidateId) === pk;
    // Day adjustments, PH cash and additions are applied once — on the last rate window.
    const carriesAdjustments = isPrimary && (!rateWindow || rateWindow.last);
    const isRegular = !p.reliever;
    const line = lineFor(c.id, did, p.shift);
    const resource = rateWindow?.resource ?? line.resource;
    const totals = computeAttendanceTotals(
      c.id,
      rateWindow ? periodDates.filter(inWindow) : periodDates,
      lineEntries as AttendanceEntryLike[],
      codes,
      isPrimary && !(unitPh?.excluded ?? []).includes(String(c.id)) && phConfig
        ? { ...phConfig, dates: Array.from(phConfig.dates).filter((d) => inWindow(String(d).slice(0, 10)) && !(unitPh?.excludedDays ?? []).includes(`${c.id}|${d}`)) }
        : null,
      c.preferred_joining_date ?? null,
      unitPh?.dayValue ?? null,
      // Weekly offs are billed by the whole contract, or by this role's Billing switch in this rate.
      woAsPresent || resource?.weeklyOffPaid === true,
    );
    if (carriesAdjustments) {
      const adj = dayAdjustmentByCandidate.get(c.id);
      if (adj) {
        totals.pDays = Math.max(0, totals.pDays + adj.pDays);
        totals.otDays = Math.max(0, totals.otDays + adj.otDays);
        totals.phDays = Math.max(0, totals.phDays + adj.phDays);
        totals.otherPaidDays = Math.max(0, totals.otherPaidDays + adj.otherPaidDays);
        totals.tDays = Math.max(0, totals.tDays + adj.tDays);
      }
      const phDisplay = phDisplayCountByCandidate.get(c.id) ?? 0;
      if (phDisplay) totals.phDays = totals.phDays + phDisplay;
    }
    const phOverride = carriesAdjustments ? phCashByCandidate.get(c.id) : undefined;
    const wages = resource
      ? computeWages(totals, resource, periodDates.length, {
          phOverrideAmount: phOverride,
          periodDates: periodDates.map((d) => new Date(d)),
          dayBases,
          epfCapEnabled,
        })
      : null;
    const candidateGender = (c.gender ?? "").toString();
    const candidateIsDisabled = Boolean(c.is_disabled);
    if (wages && carriesAdjustments) {
      const extraAdds = additionsByCandidate.get(c.id) ?? [];
      const extraDeds = deductionsByCandidate.get(c.id) ?? [];
      if (extraDeds.length > 0) wages.deductions = [...wages.deductions, ...extraDeds];
      const applied = applyEmployeeAdditions(wages, extraAdds, totals.pDays, { isDisabled: candidateIsDisabled, period: { ot: totals.otDays, ph: totals.phDays, payable_days: totals.tDays, days_in_month: periodDates.length } });
      Object.assign(wages, applied.wages);
      (wages as unknown as { additions: PerEmpItem[] }).additions = applied.additions;
      const pt = resolvePtAmount({ state: ptState, pincode: ptPincode, gender: candidateGender, earnedGross: roundGrossRupees(wages.earnedGross), slabs: ptSlabs, ranges: pincodeRanges });
      Object.assign(wages, applyPtToWageComputation(wages, pt.amount));
      if (lwfRows && pincodeRanges) {
        const lwfRes = resolveLwf(String(ptPincode ?? ""), pincodeRanges as never, lwfRows, ptState);
        const periodMonth = lwfPeriodMonth(end);
        let applies = false;
        let employee = 0;
        let employer = 0;
        if (lwfRes.kind === "match" && lwfRes.lwf.enabled) {
          const months = Array.isArray(lwfRes.lwf.deduction_months) ? lwfRes.lwf.deduction_months : [];
          if (months.length === 0 || months.includes(periodMonth)) {
            applies = true;
            employee = Number(lwfRes.lwf.employee_contribution) || 0;
            employer = Number(lwfRes.lwf.employer_contribution) || 0;
          }
        }
        Object.assign(wages, applyLwfToWageComputation(wages, { employee, employer, applies }));
      }
      Object.assign(wages, applyEpfBreakdownToWageComputation(wages, { epfCapEnabled }));
    }
    const mergedResource = resource
      ? {
          ...resource,
          // Raw contract lines keep their own flags (e.g. includeInOt) for rate formulas; merged lines are display only.
          rawComponents: resource.components,
          components: mergePayItems(resource.components),
          benefits: mergePayItems(resource.benefits ?? []),
          deductions: mergePayItems(resource.deductions ?? []),
          employerContributions: mergePayItems(resource.employerContributions ?? []),
        }
      : null;
    if (wages) {
      wages.components = mergePayItems(wages.components) as typeof wages.components;
      wages.deductions = mergePayItems(wages.deductions) as typeof wages.deductions;
      wages.employerContributions = mergePayItems(wages.employerContributions) as typeof wages.employerContributions;
    }
    return {
      id: c.id,
      rowKey: rateWindow ? `${pk}|${rateWindow.from}` : pk,
      rateWindowLabel: rateWindow
        ? `${rateWindow.from.split("-").reverse().join("-")} To ${rateWindow.to.split("-").reverse().join("-")}`
        : null,
      /** Part of the period this rate covers — a monthly amount is never counted in full for each of two rates. */
      rateWindowShare: rateWindow && periodDates.length > 0 ? periodDates.filter((d) => d >= rateWindow.from && d <= rateWindow.to).length / periodDates.length : null,
      employeeCode: c.employee_code || "",
      joiningDate: (c.preferred_joining_date ?? null) as string | null,
      name: c.full_name || "—",
      designation: designationName,
      designationId: p.designationId,
      isPrimary,
      isRegular,
      shiftHours: line.shift,
      billingDayBase: rateWindow?.billingBase ?? line.billingBase,
      /** The Present limit is one allowance per period: always the current rate's days. */
      capDayBase: line.billingBase,
      invoicePresentCap: line.invoicePresentCap,
      contractDesignationId: line.contractDesignationId,
      totals,
      /** Fixed 26 — Sunday top-up: duty above the fixed days, not billed (shown once per guard, last rate window). */
      notCounted: !rateWindow || rateWindow.last ? notCountedLine.get(`${p.candidateId}|${p.designationId ?? ""}`) ?? null : null,
      /** Whole Extra Duty days on this line (contract switch invoice_whole_ed_day_rate). */
      wholeEdDays: wholeExtraDutyDays(lineEntries as ExtraDutyOrigin[]),
      /** Whole extra shifts on Present days (contract setting invoice_double_shift_2x). */
      doubleShiftDays: doubleShiftDays(lineEntries as { code?: unknown; ot_hours?: unknown }[]),
      wages,
      resource: (mergedResource ?? resource ?? null) as ContractResourceLike | null,
      hasContract: !!resource,
    };
  }

  const rows = Array.from(pairs.entries()).flatMap(([pk, p]) => {
    const c0 = rosterById.get(p.candidateId)!;
    const did0 = p.designationId ? String(p.designationId) : "";
    const line0 = lineFor(c0.id, did0, p.shift);
    const windows = rateWindowsByShiftKey.get(shiftKey(did0, line0.shift));
    if (!windows) return [buildRow(pk, p, null)];
    return windows.map((w, i) => buildRow(pk, p, { ...w, last: i === windows.length - 1 }));
  });

  rows.sort((a, b) => {
    const an = (a.employeeCode || a.name).localeCompare(b.employeeCode || b.name);
    if (an !== 0) return an;
    if (a.isRegular !== b.isRegular) return a.isRegular ? -1 : 1;
    return a.designation.localeCompare(b.designation);
  });

  const shiftHoursByDesignation = new Map<string, number>();
  for (const r of resources) {
    const h = Number(r.shift_hours);
    shiftHoursByDesignation.set(String(r.designation_id ?? "__none__"), Number.isFinite(h) && h > 0 ? h : 8);
  }

  const strengths = invoicePoolStrength(resources.map((r) => ({ designationId: String(r.designation_id ?? ""), shiftHours: normShift(r.shift_hours as number | null | undefined), quantity: Number(r.quantity ?? 0) })));
  const allocations = allocateInvoicePresent(rows.map((row) => {
    const poolRule = { designationId: row.contractDesignationId, shiftHours: row.shiftHours };
    const rule = { ...poolRule, invoicePresentCap: row.invoicePresentCap, invoiceCapQuantity: strengths.get(invoiceCapPool("", poolRule)) ?? 0, billingDayBase: row.capDayBase };
    return { pool: invoiceCapPool(unitId, rule), order: `${row.id}|${row.rowKey}`, present: row.totals.pDays, extraDuty: row.totals.otDays, wholeExtraDuty: src.wholeEdAtDayRate ? row.wholeEdDays : undefined, cap: billingMode === "man_days" || billingMode === "man_hours" ? invoicePresentLimit(rule, periodDates) : null };
  }));
  // Present days the invoice cap moved to ED are whole extra duties too (Poonawalla bills them at the day rate).
  const invoiceRows = rows.map((row, index) => ({ ...row, wholeEdDays: row.wholeEdDays + Math.floor((allocations[index].moved ?? 0) + 1e-6), payrollTotals: row.totals, totals: { ...row.totals, pDays: allocations[index].present, otDays: allocations[index].extraDuty, otHours: allocations[index].extraDuty } }));
  return {
    rows: invoiceRows,
    billingMode,
    clientOt,
    shiftHoursByDesignation,
    billingDayBaseByDesignation,
    contractId: contractId ?? null,
    gstOption: typeof periodContract?.gst_option === "string" ? (periodContract.gst_option as string) : null,
    periodDates,
    resources,
    /** One priced contract line per role × shift (quantity from the last saved line), for contract-value totals. */
    contractLines: (() => {
      const qty = new Map<string, number>();
      for (const r of resources) {
        const did = String(r.designation_id ?? "");
        if (did) qty.set(shiftKey(did, r.shift_hours as number | null | undefined), Number(r.quantity) || 0);
      }
      return [...qty].map(([k, quantity]) => ({ quantity, resource: resourceByShiftKey.get(k) ?? null }));
    })(),
    rosterSize: new Set([...src.primary, ...src.secondary].map((c) => c.id)).size,
  };
}

export type InvoiceUnitResult = ReturnType<typeof computeInvoiceUnit>;

/** People on the contract per role and duty length (key = shiftKey). */
export function contractHeadCounts(resources: InvoiceUnitResult["resources"]): Map<string, number> {
  return new Map(resources.map((r) => [shiftKey(String(r.designation_id ?? ""), r.shift_hours as number | null | undefined), Number(r.quantity) || 0]));
}
export type InvoiceRow = InvoiceUnitResult["rows"][number];

export type InvoiceMathContext = {
  unitId: string;
  unitCode: string | null | undefined;
  customerName: string | null | undefined;
  billingMode: InvoiceBillingMode;
  invoiceSplit: InvoiceSplit;
  periodDates: string[];
  shiftHoursByDesignation: Map<string, number>;
  billingDayBaseByDesignation: Map<string, DayBase>;
  exactDayRate: boolean;
};

/** One invoice line priced exactly as the invoice page prints it. */
type InvoiceLineInput = Pick<InvoiceRow, "resource" | "wages" | "totals" | "billingDayBase" | "designationId" | "shiftHours" | "designation" | "invoicePresentCap"> & { wholeEdDays?: number; doubleShiftDays?: number };

/**
 * One invoice line priced exactly as the invoice page prints it. With the contract setting "Bill double shifts at 2x"
 * covering this period, each whole extra shift on a Present day leaves the duty lines and bills as its shift hours at
 * 2x the exact contract hourly rate (its own "Double shift (OT HRS*2x)" line).
 */
export function invoiceLineMath(r: InvoiceLineInput, ctx: InvoiceMathContext) {
  const otDays = r.totals.otDays ?? 0;
  const ds = doubleShift2xApplies(ctx.invoiceSplit, ctx.periodDates[ctx.periodDates.length - 1])
    && r.wages && r.resource && (ctx.billingMode === "man_days" || ctx.billingMode === "man_hours")
    ? Math.min(Math.floor((r.doubleShiftDays ?? 0) + 1e-6), Math.floor(otDays + 1e-6), Math.floor((r.totals.tDays ?? 0) + 1e-6))
    : 0;
  if (ds <= 0) return invoiceLineMathBase(r, ctx);
  const base = invoiceLineMathBase({
    ...r,
    // Double shifts are marked Extra Duty, never moved-Present days, so the moved count is unchanged.
    wholeEdDays: r.wholeEdDays,
    totals: { ...r.totals, tDays: (r.totals.tDays ?? 0) - ds, otDays: otDays - ds, otHours: (r.totals.otHours ?? otDays) - ds },
  }, ctx);
  const hours = Math.round(ds * base.shiftHours * 100) / 100;
  const exactHourly = base.billingDays > 0 && base.shiftHours > 0 ? base.contracted / base.billingDays / base.shiftHours : 0;
  const amount = Math.round(exactHourly * 2 * hours * 100) / 100;
  const actual = Math.round((base.actual + amount) * 100) / 100;
  const billedDays = roundDutyDays(r.totals.tDays ?? 0);
  return {
    ...base,
    billingLines: [...base.billingLines, { kind: DOUBLE_SHIFT_LINE_KIND, rate: Math.round(exactHourly * 2 * 100) / 100, quantity: hours, amount, unitLabel: "hrs" }],
    doubleShift: { days: ds, hours, amount },
    billedDays,
    billedHours: Math.round(billedDays * base.shiftHours * 100) / 100,
    actual,
    variance: Math.round((actual - base.contracted) * 100) / 100,
  };
}

function invoiceLineMathBase(r: InvoiceLineInput, ctx: InvoiceMathContext) {
  const { billingMode, invoiceSplit, periodDates, exactDayRate } = ctx;
  const monthlyBilling = r.resource ? contractMonthlyBilling(r.resource as never) : 0;
  const payrollDays =
    resolvePayrollDayCount(r.resource?.payrollDayBase ?? null, periodDates) ??
    (r.wages?.baseDays || periodDates.length || 30);
  const billingDays =
    resolvePayrollDayCount(
      r.billingDayBase ?? ctx.billingDayBaseByDesignation.get(String(r.designationId ?? "")) ?? r.resource?.payrollDayBase ?? null,
      periodDates,
      // A billing divisor is a contractual constant (e.g. 30.40), never clamped.
      { clampToPeriod: false },
    ) ?? payrollDays;
  // Contract role "Invoice day rate": the client's agreed flat per-duty rate. The period's contracted value becomes
  // that rate × the same billing divisor, so every duty (and ED split) prices at exactly the agreed rate.
  const agreedDayRate = r.resource
    ? invoiceDayFormulaRate(r.resource.invoiceDayRateFormula, (r.resource as { rawComponents?: typeof r.resource.components }).rawComponents ?? r.resource.components ?? [], { monthlyBilling, billingDays })
    : null;
  const contracted = agreedDayRate != null && billingDays > 0 ? agreedDayRate * billingDays : monthlyBilling;
  const billedDays = roundDutyDays(r.totals.tDays ?? 0);
  const shiftHours = r.shiftHours ?? ctx.shiftHoursByDesignation.get(String(r.designationId ?? "__none__")) ?? 8;
  const perHour = billingDays > 0 && shiftHours > 0 ? Math.round((contracted / billingDays / shiftHours) * 100) / 100 : 0;
  const perDay = billingDays > 0 ? Math.round((contracted / billingDays) * 100) / 100 : 0;
  const billedHours = Math.round(billedDays * shiftHours * 100) / 100;
  const billsHourly = billingMode === "man_hours";
  const unitRate = billsHourly ? perHour : perDay;
  const unitQuantity = billsHourly ? billedHours : billedDays;
  const unitLabel = billsHourly ? "hrs" : "Duty";
  const exactRate = billsHourly
    ? billingDays > 0 && shiftHours > 0 ? contracted / billingDays / shiftHours : 0
    : billingDays > 0 ? contracted / billingDays : 0;
  const rateComponents = (r.resource as { rawComponents?: { name?: unknown; amount?: unknown; includeInOt?: unknown }[] } | null)?.rawComponents ?? r.resource?.components ?? [];
  const hourlyEd = r.resource?.otBasis === "hourly"
    ? { rate: r.resource.otHourlyRate, esic: r.resource.otHourlyEsic, shiftHours }
    : null;
  const extraDutyRate = invoiceExtraDutyRate(rateComponents, {
    monthlyBilling: contracted,
    billingDays,
    edRateFormula: r.resource?.invoiceEdRateFormula ?? null,
    edFormulaFirst: r.resource?.invoiceEdFormulaFirst === true,
    hourlyEd,
  });
  const extraDutyHours = invoiceExtraDutyHours(extraDutyRate, hourlyEd, r.resource?.invoiceEdFormulaFirst === true, shiftHours);
  const contractEdLines = (invoiceSplit.edLines === true || r.invoicePresentCap) && extraDutyRate == null && (r.totals.otDays ?? 0) > 0;
  const edRateForSplit = extraDutyRate ?? (contractEdLines ? exactDayRateFor(contracted, billingDays) : null);
  // A contract role with a genuine hourly ED rate (unless the contract shows it as days) or the role's
  // "Price Extra Duty per hour" switch prices ED per hour by default.
  const hourlyEdRole =
    (r.resource?.invoiceEdPerHour === true && extraDutyRate != null) ||
    (r.resource?.otBasis === "hourly" && extraDutyRate != null && invoiceSplit.hourlyEdAsDays !== true);
  // The contract's "Extra Duty rate shown as" choice (per day / per hour) decides the line's unit; without a
  // choice, ED shows per day except for hourly ED roles. Display only: the amount is the same either way.
  const caretakerHourlyEd =
    invoiceSplit.edUnit === "hours" ? true : invoiceSplit.edUnit === "days" ? false : hourlyEdRole;
  const exactEdAmount = hourlyEdRole || (contractEdLines && !r.invoicePresentCap) || caretakerHourlyEd;
  // Contract switch: every whole extra duty bills at the day rate; only part-day extra hours stay at the ED rate.
  const hourlyRateEdDays = invoiceSplit.wholeEdAtDayRate === true
    ? Math.max(0, (r.totals.otDays ?? 0) - Math.min(r.totals.otDays ?? 0, r.wholeEdDays ?? 0))
    : r.totals.otDays ?? 0;
  const dutySplit = edRateForSplit != null && r.wages && r.resource && (billingMode === "man_days" || billsHourly)
    ? splitInvoiceDuties({ billedDays, otDays: hourlyRateEdDays, regularRate: unitRate, extraDutyRate: edRateForSplit, shiftHours, extraDutyHours, hourly: billsHourly, extraDutyHourly: caretakerHourlyEd, exactExtraDutyRate: exactEdAmount })
    : null;
  const actual = dutySplit?.actual ?? (
    !r.wages || !r.resource
      ? 0
      : billingMode === "lumpsum" || billingMode === "man_months"
        // KNOWN LIMITATION (review I1, not yet fixed): fixed-value modes bill the
        // full contracted monthly rate on EVERY row — each roster person, each
        // reliever line and each mid-month rate window — instead of once per
        // contracted resource quantity per period. No active contract uses these
        // modes today. Before enabling one, bill per contract line × quantity
        // (and prorate across rate windows) at unit level, and update the page
        // totals, print, Tally, MIS and dashboard-finance consumers together.
        ? contracted
        : Math.round((exactDayRate ? exactRate * (billsHourly ? (r.totals.tDays ?? 0) * shiftHours : (r.totals.tDays ?? 0)) : unitRate * unitQuantity) * 100) / 100);
  return {
    extraDutyRate,
    extraDutyHours,
    dutySplit,
    // The contract's "Rates shown as" switch restates every duty line per day / per hour (amounts unchanged).
    billingLines: restateBillingLinesUnit(
      invoiceDutyBillingLines({ dutySplit, edLines: invoiceSplit.edLines, unitRate, unitQuantity, actual, unitLabel, extraDutyUnitLabel: caretakerHourlyEd ? "hrs" : unitLabel }),
      billingMode === "man_days" || billsHourly ? invoiceSplit.edUnit ?? null : null,
      shiftHours,
      extraDutyHours,
    ),
    contracted,
    payrollDays,
    billingDays,
    billedDays,
    shiftHours,
    billedHours,
    perHour,
    perDay,
    unitRate,
    unitQuantity,
    unitLabel,
    actual,
    variance: Math.round((actual - contracted) * 100) / 100,
  };
}

/** Rows of one invoice part (all rows when the contract has no split). */
/**
 * Attendance lines with duties but no contract rate (no wages or no contract line):
 * they would bill 0. The invoice page and bulk generation both refuse to finalise
 * while any exist, so an issued invoice always covers every duty on the sheet.
 */
export function unbilledInvoiceRows<R extends InvoiceRow>(all: R[]): R[] {
  return all.filter((r) => (!r.wages || !r.resource) && (r.totals.tDays ?? 0) > 0);
}

export function invoicePartRows<R extends InvoiceRow>(all: R[], split: InvoiceSplit, part: string, billingMode: InvoiceBillingMode): R[] {
  if (!isSplit(split)) return all;
  const fixedValue = billingMode === "lumpsum" || billingMode === "man_months";
  return all
    .map((r) => ({ ...r, totals: totalsForPart(r.totals, r.invoicePresentCap || r.isRegular, split, part) }))
    .filter((r) => {
      if (fixedValue) return r.isRegular ? split.assign.regular === part : split.assign.reliever === part;
      return r.totals.tDays > 0;
    });
}

export type InvoiceExtraLike = { enabled: boolean; calcMode: "amount" | "percent"; percent: number; baseOverride: number | null; amount: number; quantity: number; rate: number };
const r2 = (v: number) => Math.round(v * 100) / 100;
function resolveExtras<T extends InvoiceExtraLike>(charges: T[], subtotal: number): T[] {
  return charges.map((c) => {
    if (c.calcMode !== "percent") return c;
    const base = c.baseOverride ?? subtotal;
    return { ...c, rate: r2(base), quantity: c.percent, amount: r2((base * c.percent) / 100) };
  });
}

/**
 * Taxable value of every invoice part, exactly as the page totals each tab:
 * billed lines rounded to paise, plus that part's configured extra charges.
 */
export function invoiceUnitTaxable(result: InvoiceUnitResult, ctx: Omit<InvoiceMathContext, "billingMode" | "periodDates" | "shiftHoursByDesignation" | "billingDayBaseByDesignation">, extras: InvoiceExtraLike[]) {
  const math: InvoiceMathContext = {
    ...ctx,
    billingMode: result.billingMode,
    periodDates: result.periodDates,
    shiftHoursByDesignation: result.shiftHoursByDesignation,
    billingDayBaseByDesignation: result.billingDayBaseByDesignation,
  };
  const split = ctx.invoiceSplit;
  const parts = isSplit(split) ? split.parts : [{ key: split.parts[0]?.key ?? "main", label: "" }];
  const out = parts.map((p) => {
    const rows = invoicePartRows(result.rows, split, p.key, result.billingMode);
    let actual = 0;
    for (const r of rows) {
      if (!r.wages) continue;
      actual += invoiceLineMath(r, math).actual;
    }
    const billed = r2(actual);
    const partExtras = resolveExtras(extras, billed).filter((c) => c.enabled && (!isSplit(split) || split.assign.extras === p.key));
    const extrasTotal = r2(partExtras.reduce((s, c) => s + c.amount, 0));
    const extraLines = partExtras.map((c) => ({
      description: String((c as { description?: unknown }).description ?? "") || "Extra charge",
      amount: c.amount,
    }));
    return { part: p.key, billed, extras: extrasTotal, extraLines, taxable: r2(billed + extrasTotal) };
  });
  return { parts: out, taxable: r2(out.reduce((s, p) => s + p.taxable, 0)) };
}

/**
 * Marks a promise as handled so an early failure elsewhere never surfaces as an
 * unhandled rejection; awaiting it later still throws its error.
 */
function quiet<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

/** Load one site's invoice data with the invoice page's own queries. */
export async function loadInvoiceUnitData(unitId: string, start: string, end: string): Promise<InvoiceUnitData> {
  // Every read below throws on failure: a failed load must surface as an error,
  // never as an invoice priced at the base rate or at ₹0.
  // Independent reads start together (same queries as before, no longer one
  // after another): attendance, attended roster and the period contract chain.
  const entriesP = quiet(fetchAttendanceEntriesForPeriod({ unitId, start, end }));
  // Same unit + period rows: the roster reuses them instead of re-reading.
  const attendedP = quiet(fetchAttendedCandidateIds(unitId, start, end, undefined, { entries: entriesP }));
  // WO-as-Present / exact-day-rate are read from this period's contract (the
  // one that prices the invoice), not whichever contract is active today.
  const periodContractP = quiet(fetchPeriodContract<Row>(unitId, start, end, "id, payroll_window_id, billing_type_id, gst_option, wo_as_present, exact_day_rate, invoice_whole_ed_day_rate, invoice_main_fills_posts, invoice_main_fills_from, invoice_duty_limit, invoice_client_ot"));
  const billingModeP = quiet(periodContractP.then(async (periodContract): Promise<InvoiceBillingMode> => {
    if (!periodContract?.billing_type_id) return "man_days";
    // billing_types is a master table: shared reference cache, matched by id.
    const types = await getReference<{ id: string; code?: string | null }>("billingTypes");
    const bt = types.find((t) => String(t.id) === String(periodContract.billing_type_id)) ?? null;
    return billingModeFromCode(bt?.code ?? "man_days");
  }));
  const resourcesP = quiet(periodContractP.then(async (periodContract) => {
    let resources: Row[] = [];
    let revisions: RateRevisionRow[] | null = null;
    if (periodContract?.id) {
      const { data: r, error: resourcesError } = await supabase.from("contract_resources" as never).select(RESOURCE_COLS).eq("contract_id", String(periodContract.id));
      if (resourcesError) throw resourcesError;
      resources = (r ?? []) as unknown as Row[];
      const ids = resources.map((x) => x.id).filter(Boolean).map(String);
      revisions = ids.length ? await fetchRevisions(ids) : null;
    }
    return { resources, revisions };
  }));
  const [unitRes, primaryRes, linksRes] = await Promise.all([
    supabase
      .from("units")
      .select("id, code, customer_id, epf_cap_enabled, billing_state, billing_pincode, pt_state, ph_enabled, ph_multiplier, ph_day_value, ph_excluded_candidate_ids, ph_excluded_days, customers(name)" as never)
      .eq("id", unitId)
      .maybeSingle(),
    supabase.from("candidates").select(INVOICE_CANDIDATE_COLS).eq("unit_id", unitId).eq("is_enabled", true).eq("status", "active"),
    supabase.from("candidate_units").select("candidate_id, shift_hours" as never).eq("unit_id", unitId),
  ]);
  if (unitRes.error) throw unitRes.error;
  if (primaryRes.error) throw primaryRes.error;
  if (linksRes.error) throw linksRes.error;
  const unit = (unitRes.data ?? null) as Row | null;
  const links = (linksRes.data ?? []) as unknown as { candidate_id: string; shift_hours?: number | null }[];
  const linkIds = links.map((l) => l.candidate_id);
  let secondary: InvoiceCandidate[] = [];
  if (linkIds.length > 0) {
    const { data, error } = await supabase.from("candidates").select(INVOICE_CANDIDATE_COLS).in("id", linkIds).eq("is_enabled", true).eq("status", "active");
    if (error) throw error;
    secondary = (data ?? []) as InvoiceCandidate[];
  }
  const primary = (primaryRes.data ?? []) as InvoiceCandidate[];
  const have = new Set([...primary, ...secondary].map((c) => c.id));
  let leavers: InvoiceCandidate[] = [];
  const attended = (await attendedP).filter((id) => !have.has(id));
  if (attended.length) {
    const { data, error } = await supabase.from("candidates").select(INVOICE_CANDIDATE_COLS).in("id", attended);
    if (error) throw error;
    leavers = (data ?? []) as InvoiceCandidate[];
  }
  const roster = Array.from(new Set([...primary, ...secondary, ...leavers].map((c) => c.id)));
  let additions: RawAddition[] = [];
  let deductions: RawDeduction[] = [];
  if (roster.length > 0) {
    const [addsRes, dedsRes] = await Promise.all([
      supabase
        .from("additions" as never)
        .select(ADDITION_COLS)
        .in("candidate_id", roster)
        .lte("addition_date", end)
        .or(`addition_date.gte.${start},and(repeat_monthly.eq.true,or(end_date.is.null,end_date.gte.${start}))`)
        .or(`unit_id.is.null,unit_id.eq.${unitId}`)
        .eq("status", "active"),
      supabase
        .from("deductions" as never)
        .select(DEDUCTION_COLS)
        .in("candidate_id", roster)
        .gte("deduction_date", start)
        .lte("deduction_date", end)
        .eq("status", "active")
        .or(`unit_id.is.null,unit_id.eq.${unitId}`),
    ]);
    if (addsRes.error) throw addsRes.error;
    if (dedsRes.error) throw dedsRes.error;
    additions = (addsRes.data ?? []) as unknown as RawAddition[];
    deductions = (dedsRes.data ?? []) as unknown as RawDeduction[];
  }
  const [rawEntries, periodContract, billingMode, { resources, revisions }] = await Promise.all([entriesP, periodContractP, billingModeP, resourcesP]);
  // Moved-Present days bill at the day rate only on contracts with that switch: read where each ED came from.
  const entries = periodContract?.invoice_whole_ed_day_rate === true
    ? withExtraDutyOrigins(rawEntries, await quiet(fetchExtraDutyOrigins([unitId], start, end)), unitId)
    : rawEntries;
  const billingState = (unit?.billing_state as string | null | undefined) ?? null;
  const billingPincode = (unit?.billing_pincode as string | null | undefined) ?? null;
  const ptStateRaw = (unit?.pt_state as string | null | undefined) || null;
  return {
    unitId,
    start,
    end,
    unitCode: (unit?.code as string | null | undefined) ?? null,
    customerName: ((unit?.customers as { name?: string | null } | null | undefined)?.name ?? null) as string | null,
    epfCapEnabled: (unit?.epf_cap_enabled as boolean | null | undefined) ?? true,
    ptState: ptStateRaw || billingState,
    ptPincode: ptStateRaw ? null : billingPincode,
    unitPh: unitPhFromRow(unit as never),
    woAsPresent: Boolean(periodContract?.wo_as_present),
    exactDayRate: Boolean(periodContract?.exact_day_rate),
    wholeEdAtDayRate: periodContract?.invoice_whole_ed_day_rate === true,
    primary,
    links,
    secondary,
    leavers,
    entries,
    periodContract,
    billingMode,
    resources,
    revisions,
    additions,
    deductions,
  };
}

/** Shared reference data (codes, day bases, designations, formula masters, PT/LWF, holidays). */
export async function loadInvoiceGlobals(resources: Row[] = [], revisions: RateRevisionRow[] | null = null, preloadedMasters?: Promise<Map<string, FormulaMaster>>, db = supabase): Promise<InvoiceGlobals> {
  const pages = async <T,>(build: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const out: T[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build(from, from + 999);
      if (error) throw error;
      const page = (data ?? []) as T[];
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  };
  // Master tables come from the shared reference cache (one fetch per session,
  // shared with every other screen) when reading through the app client; a
  // caller-supplied client (server/bulk) keeps its own direct reads. Rows are
  // projected to exactly the columns (and filters) the direct reads return.
  const shared = db === supabase;
  const pick = <T,>(rows: Row[], cols: string[]) => rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])) as T);
  const ref = <T,>(name: ReferenceName, cols: string[], keep: (r: Row) => boolean = () => true) =>
    getReference<Row>(name).then((rows) => pick<T>(rows.filter(keep), cols));
  const [codes, pdbs, bdbs, designations, holidays, clientHolidays, addTypes, ptSlabs, pincodeRanges, lwfRows] = await Promise.all([
    shared
      ? ref<AttendanceCodeLike>("attendanceCodes", ["code", "counts_as_present", "is_paid", "day_value"], (r) => r.enabled === true)
      : db.from("attendance_codes").select("code, counts_as_present, is_paid, day_value").eq("enabled", true).then((r) => (checkedQueryData(r) ?? []) as AttendanceCodeLike[]),
    shared
      ? ref<Row>("payrollDayBases", ["id", "method", "fixed_days", "weekly_off_day", "included_weekdays", "enabled", "weekly_off_top_up"])
      : db.from("payroll_day_bases").select("id, method, fixed_days, weekly_off_day, included_weekdays, enabled, weekly_off_top_up").then((r) => (checkedQueryData(r) ?? []) as unknown as Row[]),
    shared
      ? ref<Row>("billingDayBases", ["id", "method", "fixed_days", "weekly_off_day", "included_weekdays", "enabled", "weekly_off_top_up"])
      : db.from("billing_day_bases" as never).select("id, method, fixed_days, weekly_off_day, included_weekdays, enabled, weekly_off_top_up").then((r) => (checkedQueryData(r) ?? []) as unknown as Row[]),
    shared
      ? ref<{ id: string; name: string | null }>("designations", ["id", "name"])
      : pages<{ id: string; name: string | null }>((a, b) => db.from("designations").select("id,name").order("id").range(a, b)),
    // Ordered by month, day — the same order payroll reads them in.
    shared
      ? getReference<Row>("publicHolidays").then(enabledPublicHolidaysFromRows)
      : db.from("public_holidays" as never).select("id,name,holiday_month,holiday_day,enabled,sort_order").eq("enabled", true).order("holiday_month").order("holiday_day").then((r) => enabledPublicHolidaysFromRows((checkedQueryData(r) ?? []) as unknown as Row[])),
    shared
      ? getReference<Row>("clientHolidays").then(clientHolidaysFromRows)
      : db.from("client_holidays" as never).select("id,holiday_date,name,unit_ids,enabled").eq("enabled", true).then((r) => clientHolidaysFromRows((checkedQueryData(r) ?? []) as unknown as Row[])),
    shared
      ? ref<{ id: string; code: string | null }>("additionTypes", ["id", "code"])
      : db.from("addition_types").select("id, code").then((r) => (checkedQueryData(r) ?? []) as { id: string; code: string | null }[]),
    shared
      ? ref<PtSlabLike>("ptSlabs", ["id", "state", "region_label", "salary_min", "salary_max", "tax_per_month", "gender"])
      : db.from("professional_tax_slabs").select("id, state, region_label, salary_min, salary_max, tax_per_month, gender").then((r) => (checkedQueryData(r) ?? []) as PtSlabLike[]),
    shared
      ? ref<PincodeRangeLike>("pincodeRanges", ["state", "region_label", "range_start", "range_end", "is_excluded"])
      : db.from("pincode_ranges").select("state, region_label, range_start, range_end, is_excluded").then((r) => (checkedQueryData(r) ?? []) as PincodeRangeLike[]),
    shared
      ? ref<LwfRow>("lwf", ["id", "state", "deduction_months", "frequency", "employee_contribution", "employer_contribution", "enabled", "notes"])
      : db.from("labour_welfare_funds").select("id, state, deduction_months, frequency, employee_contribution, employer_contribution, enabled, notes").then((r) => (checkedQueryData(r) ?? []) as LwfRow[]),
  ]);
  const masters = await (preloadedMasters ?? loadFormulaMastersFor(resources, revisions, db));
  return {
    codes,
    pdbs,
    bdbs,
    designationNames: new Map(designations.map((d) => [d.id, d.name ?? ""])),
    masters,
    publicHolidays: holidays,
    clientHolidays,
    phTypeIds: new Set(addTypes.filter((t) => (t.code ?? "").toLowerCase() === "paid_holidays").map((t) => t.id)),
    ptSlabs,
    pincodeRanges,
    lwfRows,
  };
}

/** Kept for callers: contract lines keep their own formulas (see contract-hydrate), nothing to load. */
export async function loadFormulaMastersFor(_resources: Row[], _revisions: RateRevisionRow[] | null = null, _db = supabase): Promise<Map<string, FormulaMaster>> {
  return new Map();
}
