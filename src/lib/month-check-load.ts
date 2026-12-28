/**
 * Month-end check: what attendance, payroll and the invoice say for each client, read-only.
 * Every duty and rupee comes from the engines the Payroll and Invoice pages use; nothing is written.
 */
import { supabase } from "@/integrations/supabase/client";
import { computeDashboardUnitFinance } from "@/lib/dashboard-finance";
import { computePayrollUnitsTotals, type PayrollUnitRow } from "@/lib/payroll-engine";
import { computeAttendanceTotals, type AttendanceEntryLike } from "@/lib/payroll-calc";
import { dropDaysAfterLeaving } from "@/lib/attendance-roster-eligibility";
import { attendanceEntryLineKey } from "@/lib/attendance-fetch";
import { weeklyOffPaidOn, weeklyOffRules, type WeeklyOffSide } from "@/lib/weekly-off-paid";
import { roundDutyDays } from "@/lib/duty-days";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import type { FinanceSharedContext } from "@/lib/finance-shared-context";
import type { FinalInvoice } from "@/lib/final-invoice";
import type { IssuedInvoice, PersonGap, SiteMoney } from "@/lib/month-check";

export type Periods = Map<string, { start: string; end: string }>;
type Db = typeof supabase;

/** Sites priced together in one request round (same size the Invoice register uses). */
export const MONTH_CHECK_BATCH = 120;

type Entry = AttendanceEntryLike & { designation_id: string | null; shift_hours?: number | null; is_reliever?: boolean | null };

/** Duties of saved marks, counted line by line with the shared formula (no holiday or Sunday credit). */
function markedDuties(entries: Entry[], periodDates: string[], codes: Parameters<typeof computeAttendanceTotals>[3], phValue: number | null, woPaid: (e: Entry, date: string) => boolean) {
  const lines = new Map<string, Entry[]>();
  for (const e of entries) {
    const key = attendanceEntryLineKey({ ...e, entry_date: "" });
    const list = lines.get(key);
    if (list) list.push(e);
    else lines.set(key, [e]);
  }
  const byPerson = new Map<string, number>();
  let total = 0;
  for (const list of lines.values()) {
    const id = list[0].candidate_id;
    const t = computeAttendanceTotals(id, periodDates, list, codes, null, null, phValue, (date) => woPaid(list[0], date)).tDays;
    if (t <= 0) continue;
    total += t;
    byPerson.set(id, (byPerson.get(id) ?? 0) + t);
  }
  return { total: roundDutyDays(total), byPerson };
}

/** Attendance, payroll and invoice of these sites as they stand today. Sites without a contract are absent. */
export async function loadSiteMoney(periods: Periods, db: Db = supabase, context?: FinanceSharedContext | null, onPayrollRows?: (unitId: string, rows: PayrollUnitRow[]) => void): Promise<Map<string, SiteMoney>> {
  const out = new Map<string, SiteMoney>();
  if (!periods.size) return out;
  type People = Map<string, { name: string; duties: number }>;
  const sheet = new Map<string, { marked: number; markedBy: Map<string, number>; leftOut: SiteMoney["leftOut"]; people: People; clientOt: SiteMoney["clientOt"]; fixedValue: boolean }>();
  const paid = new Map<string, { duties: number; people: People; unpaid: SiteMoney["unpaid"]; blocked: string | null }>();
  const add = (m: People, id: string, name: string, duties: number) => {
    const p = m.get(id) ?? { name, duties: 0 };
    p.duties = roundDutyDays(p.duties + duties);
    m.set(id, p);
  };
  const [invoices] = await Promise.all([
    computeDashboardUnitFinance(periods, db, context, (unitId, { data, result, codes }) => {
      const roster = [...data.primary, ...data.secondary, ...data.leavers];
      const ids = new Set(roster.map((c) => c.id));
      const saved = data.entries as unknown as Entry[];
      const counted = new Set(dropDaysAfterLeaving(saved.filter((e) => ids.has(e.candidate_id)), roster));
      // A weekly off is a marked duty only when both payroll and the invoice count it (role switches may differ).
      const wo = (side: WeeklyOffSide) => weeklyOffRules(data.resources, data.revisions ?? [], result.periodDates[0], result.periodDates.at(-1)!, side);
      const billed = wo("billing"), paidOff = wo("salary");
      const both = (e: Entry, date: string) => data.woAsPresent || [billed, paidOff].every((r) => weeklyOffPaidOn(r, e.designation_id, e.shift_hours, date));
      const count = (list: Entry[]) => markedDuties(list, result.periodDates, codes, data.unitPh?.dayValue ?? null, both);
      const all = count(saved);
      const missed = count(saved.filter((e) => !counted.has(e)));
      const names = new Map(roster.map((c) => [c.id, c.full_name ?? ""]));
      const people: People = new Map();
      for (const r of result.rows) if ((r.totals.tDays ?? 0) > 0) add(people, r.id, String(r.name ?? ""), r.totals.tDays);
      sheet.set(unitId, {
        marked: all.total,
        markedBy: all.byPerson,
        leftOut: { people: missed.byPerson.size, duties: missed.total, names: [...missed.byPerson.keys()].map((id) => names.get(id) ?? "").filter(Boolean) },
        people,
        clientOt: result.clientOt ? { duties: result.clientOt.duties, ours: result.clientOt.ours } : null,
        fixedValue: result.billingMode === "lumpsum" || result.billingMode === "man_months",
      });
    }),
    computePayrollUnitsTotals(periods, db, context, undefined, {
      onRows: (unitId, rows, blocked) => {
        onPayrollRows?.(unitId, rows);
        const people: People = new Map();
        const unpaid: SiteMoney["unpaid"] = [];
        let duties = 0;
        for (const r of rows) {
          const t = r.totals.tDays ?? 0;
          if (r.wages) { duties += t; add(people, r.id, r.name, t); }
          else if (t > 0) unpaid.push({ name: r.name, designation: r.designation, duties: t });
        }
        paid.set(unitId, { duties: roundDutyDays(duties), people, unpaid, blocked });
      },
    }),
  ]);
  for (const [unitId, inv] of invoices) {
    const s = sheet.get(unitId);
    if (!s) continue;
    const p = paid.get(unitId) ?? { duties: 0, people: new Map() as People, unpaid: [], blocked: null };
    const gaps: PersonGap[] = [];
    for (const id of new Set([...s.people.keys(), ...p.people.keys()])) {
      const attendance = s.people.get(id)?.duties ?? 0;
      const payroll = p.people.get(id)?.duties ?? 0;
      if (Math.abs(attendance - payroll) > 0.01) gaps.push({ name: s.people.get(id)?.name || p.people.get(id)?.name || "", marked: s.markedBy.get(id) ?? 0, attendance, payroll });
    }
    const mis = inv.parts.flatMap((x) => x.mis);
    const uniq = (list: (number | null)[]) => [...new Set(list.filter((n): n is number => n != null && n > 0))].sort((a, b) => a - b);
    out.set(unitId, {
      internal: inv.internal,
      markedDuties: s.marked,
      countedDuties: roundDutyDays([...s.people.values()].reduce((t, x) => t + x.duties, 0)),
      leftOut: s.leftOut,
      payrollDuties: p.duties,
      payrollBlocked: p.blocked,
      unpaid: p.unpaid,
      gaps: gaps.sort((a, b) => Math.abs(b.attendance - b.payroll) - Math.abs(a.attendance - a.payroll)),
      billedDuties: s.fixedValue ? null : roundDutyDays(mis.reduce((t, m) => t + m.billedDays, 0)),
      otDuties: roundDutyDays(mis.reduce((t, m) => t + m.otDays, 0)),
      clientOt: s.clientOt,
      rates: { perDay: uniq(mis.map((m) => m.perDay)), ot: uniq(mis.map((m) => m.extraDutyRate)), monthly: uniq(mis.map((m) => m.contracted)) },
      unbilled: inv.unbilled,
      amount: inv.invoice_amount,
      parts: inv.parts.map((x) => ({ key: x.key, label: x.label, amount: x.taxable })),
    });
  }
  return out;
}

const UNIT_COLS = "id, code, name, alias_name, status, customer_id, branch_sap_code, customers(name, is_own_company)";
export type SiteIdentity = { id: string; code: string; name: string; alias: string | null; sap: string | null; customerId: string; customer: string; active: boolean; ownCompany: boolean };

/** Code, name, nickname, SAP code and on/off state of these sites, switched-off ones included. */
export async function fetchSiteIdentities(ids: string[]): Promise<Map<string, SiteIdentity>> {
  type Row = { id: string; code: string | null; name: string | null; alias_name: string | null; status: string | null; customer_id: string | null; branch_sap_code: string | null; customers: { name: string | null; is_own_company: boolean | null } | null };
  const rows = await fetchInChunks<Row>(ids, (chunk, a, b) => supabase.from("units").select(UNIT_COLS as never).in("id", chunk).order("id").range(a, b) as never);
  return new Map(rows.map((r) => [r.id, {
    id: r.id, code: r.code ?? "", name: r.name || r.code || "", alias: r.alias_name, sap: r.branch_sap_code,
    customerId: r.customer_id ?? "", customer: r.customers?.name ?? "", active: r.status === "active", ownCompany: r.customers?.is_own_company === true,
  }]));
}

/** Every site with a saved attendance sheet ending in the month (the registers list active clients only). */
export async function fetchMonthSheetSites(from: string, to: string): Promise<Periods> {
  const rows = await fetchAllPages<{ unit_id: string; period_start: string; period_end: string }>((a, b) =>
    supabase.from("attendance_sheets" as never).select("unit_id, period_start, period_end")
      .gte("period_end", from).lte("period_end", to).order("period_end").order("id").range(a, b) as never);
  return new Map(rows.map((r) => [r.unit_id, { start: r.period_start, end: r.period_end }]));
}

/** Sites with at least one attendance mark inside their period. */
export async function fetchMarkedSites(periods: Periods): Promise<Set<string>> {
  const list = [...periods].map(([unit_id, p]) => ({ unit_id, start: p.start, end: p.end }));
  const out = new Set<string>();
  for (let i = 0; i < list.length; i += 500) {
    const { data, error } = await supabase.rpc("attendance_filled_units" as never, { p_periods: list.slice(i, i + 500) } as never);
    if (error) throw error;
    for (const row of (data ?? []) as Array<string | { attendance_filled_units: string }>) out.add(typeof row === "string" ? row : row.attendance_filled_units);
  }
  return out;
}

/** Duties on the latest processed payslips, per payroll run. */
export async function fetchProcessedDuties(runIds: string[]): Promise<Map<string, number>> {
  type Row = { payroll_run_id: string; version: number; paid_days: number | string | null };
  const rows = await fetchInChunks<Row>(runIds, (chunk, a, b) =>
    supabase.from("payroll_run_snapshots" as never).select("payroll_run_id, version, paid_days").in("payroll_run_id", chunk).order("id").range(a, b) as never);
  const latest = new Map<string, number>();
  for (const r of rows) latest.set(r.payroll_run_id, Math.max(latest.get(r.payroll_run_id) ?? 0, Number(r.version) || 0));
  const out = new Map<string, number>();
  for (const r of rows) if ((Number(r.version) || 0) === latest.get(r.payroll_run_id)) out.set(r.payroll_run_id, roundDutyDays((out.get(r.payroll_run_id) ?? 0) + (Number(r.paid_days) || 0)));
  return out;
}

/** Final invoices of the month by site, from the shared (site, period, part) map. */
export function issuedBySite(finals: Map<string, FinalInvoice>, periods: Periods): Map<string, IssuedInvoice[]> {
  const out = new Map<string, IssuedInvoice[]>();
  for (const [key, f] of finals) {
    const [unitId, start, end, part] = key.split("|");
    const p = periods.get(unitId);
    if (!p || p.start !== start || p.end !== end) continue;
    const list = out.get(unitId) ?? [];
    list.push({ id: f.id, part: part ?? "main", invoiceNo: f.invoice_no, amount: f.taxable_value ?? null, sites: f.site_count ?? 1 });
    out.set(unitId, list);
  }
  return out;
}
