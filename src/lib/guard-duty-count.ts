// "Count the guard's duties across all his sites" (owner 25-Dec): one pot of regular duties per guard per
// month (26, or whatever the contract's payroll days give). 16 + 10 + 5 duties at three sites = 26 regular,
// paid at the sites that own them, + 5 OT. Contract option `salary_guard_count_from`; off = nothing here runs.
// Pure: payroll, the employee duty sheet and the counter on the attendance sheet all read the same result.
import { supabase } from "@/integrations/supabase/client";
import { esiCeilingDecision, zeroEsiAboveCeiling, EXTRA_DUTY_COMPONENT_RE, type ContractResourceLike, type WageComputation } from "./payroll-calc";
import { isMonthlyFlatPayrollLine } from "./payroll-contract-rules";
import { dutyLimitFor, normalizeDutyLimit, type DutyLimit } from "./duty-limit";
import { codesWithPhValue, fillPostsFirst, type TopUpCode } from "./weekly-off-top-up";
import { lineMonthlyLimit } from "./payroll-rate-segments";

export type DutyRow = {
  candidateId: string; unitId: string; date: string; designationId: string | null; shift: number | null;
  /** As saved now (after the main-site rule). */
  code: string; ot: number; isReliever: boolean;
  /** As marked, before the main-site rule moved it to OT (null = never moved). */
  origCode: string | null; origOt: number | null;
  /** "Reliever (OT)" was chosen by hand for this guard at this site: stays OT. */
  chosenOt: boolean;
};
export type DutySite = { unitId: string; code: string; name: string; start: string; end: string; on: boolean; secondDuty: "ot" | "regular"; /** Regular duties per guard chosen on the contract. */ limit?: DutyLimit; /** What a PH mark is worth at this site (null = the code's own value). */ phValue?: number | null };
export type DutyLine = { unitId: string; designationId: string | null; designation: string | null; base: number | null; days: string | null; /** Payroll days "5th Sunday as P". */ fifthSunday?: boolean };
/** A payslip already processed for this guard at a site: its OT days, and whether it took the once-a-month charges. */
export type DutyPaid = { candidateId: string; unitId: string; ot: number; monthly: boolean; /** An attendance correction is open there: that site's own calculation is free again. */ amending?: boolean };
export type DutyFeed = { sites: DutySite[]; lines: DutyLine[]; rows: DutyRow[]; paid?: DutyPaid[] };
export type DutyCode = { code: string; counts_as_present?: boolean | null; day_value?: number | null };

export type CountedRow = DutyRow & {
  /** Regular / OT duties of this row under the count. */
  regular: number; overtime: number;
  /** What payroll reads instead of the saved mark. */
  newCode: string; newOt: number;
  /** Another site already holds this date's regular duty. */
  secondDuty: boolean;
};
export type GuardCount = {
  candidateId: string; start: string; end: string;
  /** Regular duties one month allows; null = the contract has no such number, so nothing goes to OT for being above it. */
  base: number | null;
  /** Site that fills first (most duties); once-a-month charges stay here. */
  mainUnitId: string;
  siteOrder: string[];
  regular: number; overtime: number;
  /** 5th Sundays paid as P at the main site (its "5th Sunday as P" days choice); part of his number, not of `regular`. */
  sundays: string[];
  /** Regular duties at sites without the option: they use up his number first. */
  usedElsewhere: number;
  rows: CountedRow[];
};

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const cents = (n: number) => Math.round(n * 100) / 100;
const EPS = 1e-9;

export function parseDutyFeed(raw: unknown): DutyFeed {
  const x = (raw ?? {}) as { sites?: Record<string, unknown>[]; lines?: Record<string, unknown>[]; rows?: unknown[][]; paid?: unknown[][] };
  const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    sites: (x.sites ?? []).map((s) => ({
      unitId: String(s.u), code: String(s.code ?? ""), name: String(s.name ?? ""), start: String(s.s).slice(0, 10), end: String(s.e).slice(0, 10),
      on: s.on === true, secondDuty: s.sd === "regular" ? "regular" : "ot", limit: normalizeDutyLimit(s.lim), phValue: num(s.ph),
    })),
    lines: (x.lines ?? []).map((l) => ({ unitId: String(l.u), designationId: l.d ? String(l.d) : null, designation: l.n ? String(l.n) : null, base: num(l.base), days: l.days ? String(l.days) : null, fifthSunday: l.sun === true })),
    rows: (x.rows ?? []).map((r) => ({
      candidateId: String(r[0]), unitId: String(r[1]), date: String(r[2]).slice(0, 10), designationId: r[3] ? String(r[3]) : null, shift: num(r[4]),
      code: String(r[5] ?? ""), ot: Number(r[6]) || 0, isReliever: r[7] === 1,
      origCode: r[8] == null ? null : String(r[8]), origOt: r[9] == null ? null : Number(r[9]) || 0, chosenOt: r[10] === 1,
    })),
    paid: (x.paid ?? []).map((r) => ({ candidateId: String(r[0]), unitId: String(r[1]), ot: Number(r[2]) || 0, monthly: r[3] === 1, amending: r[4] === 1 })),
  };
}

/** Every duty of these people in each site's own salary period ending in the month of `periodEnd`. Throws; never guesses. */
export async function fetchDutyFeed(candidateIds: string[], periodEnd: string, db: typeof supabase = supabase): Promise<DutyFeed> {
  const ids = Array.from(new Set(candidateIds.filter(Boolean)));
  const out: Required<DutyFeed> = { sites: [], lines: [], rows: [], paid: [] };
  for (let i = 0; i < ids.length; i += 1500) {
    const { data, error } = await db.rpc("guard_month_duties" as never, { _cands: ids.slice(i, i + 1500), _month: `${periodEnd.slice(0, 7)}-01` } as never);
    if (error) throw new Error(`Duties at other sites could not be read: ${error.message}`);
    const f = parseDutyFeed(data);
    const have = new Set(out.sites.map((s) => s.unitId));
    out.sites.push(...f.sites.filter((s) => !have.has(s.unitId)));
    const lines = new Set(out.lines.map((l) => `${l.unitId}|${l.designationId}`));
    out.lines.push(...f.lines.filter((l) => !lines.has(`${l.unitId}|${l.designationId}`)));
    out.rows.push(...f.rows);
    out.paid.push(...(f.paid ?? []));
  }
  return out;
}

export function presentValue(code: string, codes: Map<string, DutyCode>): number {
  const c = codes.get(code.trim());
  return c && c.counts_as_present ? (c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value)) : 0;
}

/**
 * Counts each guard who worked at two or more sites that have the option on, in the same salary period;
 * and, when the contract names its own number (26, 27, full month…), the guards of one site too.
 * Everyone else is left out of the result, so their salary is worked out exactly as before.
 *
 * Order: the site with most duties fills first, then the next, dates in order. One regular duty a day
 * (a second duty the same day is OT unless the contract of the site where it was done says it is regular). OT marked on a
 * Present day or in the OT row, a worked weekly off and a hand-chosen "Reliever (OT)" stay OT. PH, leave,
 * offs untouched. Regular duties at a site without the option stay as they are and use up his number first.
 *
 * A site whose payroll is already processed keeps what its payslip paid (regular and OT) and fills first, so
 * duties added elsewhere later can never lift him above his number. `forUnit` = the site being worked out now:
 * its own payslip binds it too, except while an attendance correction (amendment) is open there.
 */
export function countGuardDuties(feed: DutyFeed, codeList: DutyCode[], opts: { assumeOn?: boolean; forUnit?: string } = {}): Map<string, GuardCount[]> {
  const codes = new Map(codeList.map((c) => [String(c.code).trim(), c]));
  const full = codes.has("P") ? "P" : codeList.find((c) => presentValue(c.code, codes) === 1)?.code ?? "P";
  const half = codeList.find((c) => presentValue(c.code, codes) === 0.5)?.code ?? null;
  const sites = new Map(feed.sites.map((s) => [s.unitId, s]));
  const lineOf = new Map(feed.lines.map((l) => [`${l.unitId}|${l.designationId ?? ""}`, l]));
  const paidOf = new Map((opts.assumeOn ? [] : feed.paid ?? []).filter((p) => p.unitId !== opts.forUnit || !p.amending).map((p) => [`${p.candidateId}|${p.unitId}`, p]));
  const groups = new Map<string, DutyRow[]>();
  for (const r of feed.rows) {
    const s = sites.get(r.unitId);
    if (!s || !(s.on || opts.assumeOn)) continue;
    const k = `${r.candidateId}|${s.start}|${s.end}`;
    const list = groups.get(k);
    if (list) list.push(r); else groups.set(k, [r]);
  }
  const offRows = new Map<string, DutyRow[]>();
  if (!opts.assumeOn) for (const r of feed.rows) if (sites.get(r.unitId)?.on === false) offRows.set(r.candidateId, [...(offRows.get(r.candidateId) ?? []), r]);
  const out = new Map<string, GuardCount[]>();
  for (const [key, list] of groups) {
    const [candidateId, start, end] = key.split("|");
    const items = list.map((r) => {
      const code = r.origCode ?? r.code, ot = r.origOt ?? r.ot;
      const marked = presentValue(code, codes);
      // A reliever line holding only OT (no mark) is that day's duty at this site: it may be the regular one.
      // The same on a regular guard's line is the sheet's OT row, and stays OT.
      const onlyOt = r.isReliever && marked === 0 && code.trim() === "" && ot >= 1 - EPS;
      return { r, code, ot, marked, can: r.chosenOt ? 0 : marked > 0 ? marked : onlyOt ? 1 : 0, duty: marked + ot };
    });
    const bySite = new Map<string, { duty: number; regularHere: boolean; first: string; line: Map<string, number> }>();
    for (const x of items) {
      if (x.duty <= 0) continue;
      const s = bySite.get(x.r.unitId) ?? { duty: 0, regularHere: false, first: x.r.date, line: new Map() };
      s.duty = r4(s.duty + x.duty);
      if (!x.r.isReliever) s.regularHere = true;
      if (x.r.date < s.first) s.first = x.r.date;
      const d = x.r.designationId ?? "";
      s.line.set(d, (s.line.get(d) ?? 0) + x.duty);
      bySite.set(x.r.unitId, s);
    }
    if (!bySite.size) continue;
    // A client with only hand-chosen OT carries no once-a-month charges, so it is never the main one while another can be.
    const canBeMain = new Set(items.filter((x) => x.can > 0).map((x) => x.r.unitId));
    const order = [...bySite].sort(([ua, a], [ub, b]) =>
      Number(canBeMain.has(ub)) - Number(canBeMain.has(ua)) || b.duty - a.duty || Number(b.regularHere) - Number(a.regularHere) || (a.first < b.first ? -1 : a.first > b.first ? 1 : ua < ub ? -1 : 1)).map(([u]) => u);
    const locked = new Map<string, number>();
    for (const u of order) {
      const p = paidOf.get(`${candidateId}|${u}`);
      if (p) locked.set(u, Math.max(0, r4(bySite.get(u)!.duty - p.ot)));
    }
    if (locked.size && locked.size < order.length) {
      // The once-a-month charges stay where a payslip already took them; else on a payslip still to come.
      const first = order.find((u) => paidOf.get(`${candidateId}|${u}`)?.monthly) ?? order.find((u) => !locked.has(u))!;
      order.splice(0, order.length, first, ...order.filter((u) => u !== first));
    }
    const main = bySite.get(order[0])!;
    const mainRole = [...main.line].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? "";
    // The number chosen on the main site's contract; "as in the designation" = its own payroll days.
    const chosen = dutyLimitFor(sites.get(order[0])!.limit, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1);
    // One site and no number of its own: the designation's payroll days already do this job.
    if (bySite.size < 2 && chosen == null) continue;
    const base = chosen ?? lineOf.get(`${order[0]}|${mainRole}`)?.base ?? null;
    const rank = new Map([...order].sort((a, b) => Number(locked.has(b)) - Number(locked.has(a))).map((u, i) => [u, i]));
    const sorted = [...items].sort((a, b) =>
      (rank.get(a.r.unitId) ?? 99) - (rank.get(b.r.unitId) ?? 99) || (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : 0) || b.marked - a.marked);
    const dayTaken = new Map<string, number>();
    let usedElsewhere = 0;
    for (const r of offRows.get(candidateId) ?? []) {
      const v = r.date >= start && r.date <= end ? presentValue(r.code, codes) : 0;
      if (v <= 0) continue;
      usedElsewhere = r4(usedElsewhere + v);
      dayTaken.set(r.date, (dayTaken.get(r.date) ?? 0) + v);
    }
    let sundays: string[] = [];
    if (base != null && lineOf.get(`${order[0]}|${mainRole}`)?.fifthSunday) {
      const periodDates: string[] = [];
      for (let t = Date.parse(start); t <= Date.parse(end); t += 86_400_000) periodDates.push(new Date(t).toISOString().slice(0, 10));
      const elsewhere = new Set([...items.filter((x) => x.r.unitId !== order[0] && x.duty > 0).map((x) => x.r.date), ...dayTaken.keys()]);
      const mine = items.filter((x) => x.r.unitId === order[0] && (x.r.designationId ?? "") === mainRole)
        .map((x) => ({ candidate_id: candidateId, designation_id: mainRole, entry_date: x.r.date, code: x.code, ot_hours: x.ot, is_reliever: false, shift_hours: x.r.shift }));
      // An off day he worked at another site is used: the credit goes to a Sunday he really had free.
      for (const e of mine) if (elsewhere.has(e.entry_date) && !items.some((x) => x.r.unitId === order[0] && x.r.date === e.entry_date && x.duty > 0)) { e.code = ""; e.ot_hours = 1; }
      for (const d of elsewhere)
        if (new Date(`${d}T00:00:00Z`).getUTCDay() === 0 && !mine.some((e) => e.entry_date === d))
          mine.push({ candidate_id: candidateId, designation_id: mainRole, entry_date: d, code: "", ot_hours: 1, is_reliever: false, shift_hours: mine[0]?.shift_hours ?? null });
      sundays = fillPostsFirst(mine, { periodDates, codes: codesWithPhValue(codeList as TopUpCode[], sites.get(order[0])!.phValue ?? null), roles: new Map([[mainRole, { base, posts: 1, fillPosts: true }]]) })
        .credits.map((c) => c.date)
        // No free Sunday left: the credit sits on a Sunday he worked here as OT (that OT stays), never on another site's day.
        .map((d) => (elsewhere.has(d) ? mine.find((e) => !elsewhere.has(e.entry_date) && Number(e.ot_hours) > 0 && !presentValue(String(e.code ?? ""), codes) && new Date(`${e.entry_date}T00:00:00Z`).getUTCDay() === 0)?.entry_date ?? d : d))
        .filter((d) => !elsewhere.has(d));
    }
    let left = base == null ? Infinity : Math.max(0, r4(base - usedElsewhere - sundays.length));
    const done = new Map<DutyRow, CountedRow>();
    let regular = 0, overtime = 0;
    for (const x of sorted) {
      const { r } = x;
      const taken = dayTaken.get(r.date) ?? 0;
      // Each site follows its own contract (owner 29-Dec: L&T counts it as regular until 26, other clients do not).
      const dayRoom = sites.get(r.unitId)!.secondDuty === "regular" ? Infinity : Math.max(0, 1 - taken);
      const kept = locked.get(r.unitId);
      const fits = kept != null ? Math.min(x.can, kept) : Math.min(x.can, left, dayRoom);
      // Whole marks only: a full day, or a half day when the half-day code exists.
      const give = x.can > 0 && fits >= x.can - EPS ? x.can : fits >= 0.5 - EPS && x.can > 0.5 && half ? 0.5 : 0;
      const over = r4(x.duty - give);
      let newCode = x.code;
      if (x.can > 0 && x.marked > 0) newCode = give === x.marked ? x.code : give === 0.5 && half ? half : "";
      else if (x.can > 0 && give > 0) newCode = give === 0.5 && half ? half : full;
      else if (x.marked > 0) newCode = ""; // hand-chosen reliever: all OT
      done.set(r, { ...r, regular: give, overtime: over, newCode, newOt: over, secondDuty: x.duty > 0 && taken > 0 });
      if (give > 0) dayTaken.set(r.date, taken + give);
      if (kept != null) locked.set(r.unitId, r4(kept - give));
      left = r4(Math.max(0, left - give)); regular = r4(regular + give); overtime = r4(overtime + over);
    }
    const res: GuardCount = { candidateId, start, end, base, mainUnitId: order[0], siteOrder: order, regular, overtime, sundays, usedElsewhere, rows: list.map((r) => done.get(r)!) };
    out.set(candidateId, [...(out.get(candidateId) ?? []), res]);
  }
  return out;
}

/** The guard's count for one site's period, or null when the option does not touch him there. */
export function countFor(counts: Map<string, GuardCount[]> | null | undefined, candidateId: string, unitId: string, start: string, end: string): GuardCount | null {
  return (counts?.get(candidateId) ?? []).find((g) => g.start === start && g.end === end && g.siteOrder.includes(unitId)) ?? null;
}

type Entry = { candidate_id: string; entry_date: string; designation_id?: string | null; shift_hours?: number | null; code?: string | null; ot_hours?: number | string | null };

/** This site's saved entries re-read under the count. A saved duty the feed does not hold stops the calculation. */
export function countedEntries<E extends Entry>(saved: E[], g: GuardCount, unitId: string): E[] {
  const pool = g.rows.filter((r) => r.unitId === unitId);
  return saved.map((e) => {
    const same = (r: CountedRow, exact: boolean) =>
      r.date === String(e.entry_date).slice(0, 10) && r.code === String(e.code ?? "") && Math.abs(r.ot - (Number(e.ot_hours) || 0)) < 1e-6 &&
      (!exact || ((r.designationId ?? null) === (e.designation_id ?? null) && (r.shift ?? 0) === (Number(e.shift_hours) || 0)));
    let i = pool.findIndex((r) => same(r, true));
    if (i < 0) i = pool.findIndex((r) => same(r, false));
    if (i < 0) {
      if (!String(e.code ?? "").trim() && !(Number(e.ot_hours) > 0)) return e;
      throw new Error("Attendance changed while the duties at all sites were being counted. Calculate again.");
    }
    const [r] = pool.splice(i, 1);
    return { ...e, code: r.newCode, ot_hours: r.newOt };
  });
}

const LWF_RE = /\blwf\b|labou?r\s*welfare/i;

/**
 * Month limits for a guard paid at several sites: each payslip carries its share (regular duties here ÷
 * regular duties everywhere) of a monthly limit such as PF on ₹15,000, once-a-month charges stay on the
 * main site's payslip, and the ESIC limit is tested on the full month's pay, not on this site's part.
 */
export function applyGuardMonthLimits(wages: WageComputation, resource: ContractResourceLike, a: { share: number; isMain: boolean; /** `lwf_month_sites` already names the client that takes his LWF. */ lwfDecided?: boolean }): string[] {
  const notes: string[] = [];
  const share = Math.min(1, Math.max(0, a.share));
  for (const side of ["deductions", "employerContributions"] as const) {
    wages[side] = wages[side].map((line) => {
      if (!(line.amount > 0)) return line;
      if (a.lwfDecided && LWF_RE.test(line.name)) return line;
      if (!a.isMain && (isMonthlyFlatPayrollLine(line) || LWF_RE.test(line.name))) {
        notes.push(`${line.name}: charged once a month, on the main site's payslip.`);
        return { ...line, amount: 0 };
      }
      const limit = lineMonthlyLimit(line);
      if (limit > 0 && share < 1 && line.amount > limit * share + 0.005) {
        notes.push(`${line.name}: monthly limit ₹${limit} shared over all sites; this site's part is ₹${cents(limit * share)}.`);
        return { ...line, amount: cents(limit * share) };
      }
      return line;
    });
  }
  if (share > 0 && share < 1) {
    const regular = wages.components.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name)).map((c) => ({ ...c, amount: (Number(c.amount) || 0) / share }));
    const esi = esiCeilingDecision({
      deductions: resource.deductions, employerContributions: resource.employerContributions, rateComponents: resource.components,
      earnedComponents: regular, earnedGrossExcludingEd: cents(regular.reduce((x, c) => x + c.amount, 0)), savedContractOnly: true,
    });
    if (esi.above) {
      const before = JSON.stringify([wages.deductions, wages.employerContributions]);
      wages.deductions = zeroEsiAboveCeiling(wages.deductions);
      wages.employerContributions = zeroEsiAboveCeiling(wages.employerContributions);
      if (JSON.stringify([wages.deductions, wages.employerContributions]) !== before) notes.push(`ESIC: the full month's pay over all sites is above ₹${esi.ceiling}.`);
    }
  }
  if (notes.length) {
    wages.totalDeductions = cents(wages.deductions.reduce((n, x) => n + (Number(x.amount) || 0), 0));
    wages.totalEmployerContributions = cents(wages.employerContributions.reduce((n, x) => n + (Number(x.amount) || 0), 0));
    wages.netPay = Math.max(0, cents(wages.earnedGross - wages.totalDeductions));
    wages.employerCost = cents(wages.earnedGross + wages.totalEmployerContributions);
  }
  return notes;
}
