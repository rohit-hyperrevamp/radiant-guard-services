/**
 * Sunday top-up days choices (owner 22-Dec, L&T; any client by picking that Billing / Payroll days
 * choice on a role). A site role's month is worth `base` duties per post: "Days minus 4 — 5th Sunday
 * as P" = period days − 4 (30 → 26, 31 → 27), so a period with 5 Sundays gets one Sunday as P;
 * the older "Fixed 26 — Sunday top-up" = 26. When the
 * period has fewer working days (period days − Sundays) than that, Sundays fill the gap:
 *
 *   credits = (base − working days) × posts, never more than base × posts minus the days the posts
 *   were covered (working days once per post, Sundays only when their own guard worked them).
 *
 * The credit covers the calendar only, never absences. Each Sunday belongs to the guard who covered
 * that week (most worked days Mon–Sat before it; if nobody worked then, the Mon–Sat after it); a tie
 * goes to the regular guard. Credits go one at a time to whoever has the most such Sundays left
 * (tie → regular, then more worked days). A regular guard's credit is a Present day, a reliever's
 * credit is Extra Duty (owner 22-Dec).
 *
 * The credits are returned as virtual entries on the credited Sundays and are added only to what
 * the engines count — the saved muster is never changed (muster shows only real codes).
 */

export type TopUpEntry = {
  candidate_id: string;
  entry_date: string;
  code: string | null;
  ot_hours: number | string | null;
  designation_id?: string | null;
  is_reliever?: boolean | null;
  shift_hours?: number | string | null;
};

export type TopUpCode = { code: string; counts_as_present: boolean; day_value?: number | null };

export type TopUpRole = {
  /** Duties a post is worth in the month (the days choice's fixed days, 26). */
  base: number;
  /** Posts on the contract for this role (contract quantity), at least 1. */
  posts: number;
};

export type WeeklyOffCredit = {
  candidateId: string;
  designationId: string | null;
  date: string;
  /** true = paid / billed as Extra Duty (reliever), false = a Present day (regular guard). */
  extraDuty: boolean;
};

/** Marker on the virtual entries so pages can tell them from saved ones. */
export const WEEKLY_OFF_CREDIT = "weekly_off_credit" as const;

const isSunday = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay() === 0;
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Saved marks that mean a weekly off. */
const OFF_MARKS = new Set(["WO", "W", "W/O", "WOFF", "OFF"]);

/** Duty a saved entry carries: present code value + Extra Duty. */
function dutyOf(e: TopUpEntry, codes: Map<string, TopUpCode>): number {
  const c = codes.get(String(e.code ?? "").trim());
  const present = c && c.counts_as_present ? (c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value)) : 0;
  return present + (Number(e.ot_hours) || 0);
}

/**
 * Credits for one site, per role. `roles` lists only the roles whose days choice is the Sunday
 * top-up (key = designation id). Pure: same inputs, same credits, on every page and engine.
 */
export function weeklyOffCredits(opts: {
  entries: TopUpEntry[];
  periodDates: string[];
  codes: TopUpCode[];
  roles: Map<string, TopUpRole>;
}): WeeklyOffCredit[] {
  const { periodDates, roles } = opts;
  if (!roles.size || !periodDates.length) return [];
  const dates = periodDates.map((d) => d.slice(0, 10));
  const inPeriod = new Set(dates);
  const sundays = dates.filter(isSunday);
  const workingDays = dates.length - sundays.length;
  const codes = new Map(opts.codes.map((c) => [c.code, c]));
  const out: WeeklyOffCredit[] = [];

  for (const [designationId, role] of roles) {
    const base = Number(role.base) || 0;
    const posts = Math.max(1, Math.round(Number(role.posts) || 1));
    const perPost = base - workingDays;
    if (base <= 0 || perPost <= 0) continue;

    // Worked duty per guard per date on this role (regular and reliever lines together).
    type Guard = { id: string; reliever: boolean; worked: number; byDate: Map<string, number>; presentByDate: Map<string, number>; offMarks: Set<string> };
    const guards = new Map<string, Guard>();
    for (const e of opts.entries) {
      if (String(e.designation_id ?? "") !== designationId) continue;
      const date = String(e.entry_date).slice(0, 10);
      if (!inPeriod.has(date)) continue;
      const duty = dutyOf(e, codes);
      let g = guards.get(e.candidate_id);
      if (!g) {
        g = { id: e.candidate_id, reliever: true, worked: 0, byDate: new Map(), presentByDate: new Map(), offMarks: new Set() };
        guards.set(e.candidate_id, g);
      }
      if (duty > 0 && !e.is_reliever) g.reliever = false;
      if (duty <= 0) {
        if (OFF_MARKS.has(String(e.code ?? "").trim().toUpperCase())) g.offMarks.add(date);
        continue;
      }
      g.worked += duty;
      g.byDate.set(date, (g.byDate.get(date) ?? 0) + duty);
      const present = duty - (Number(e.ot_hours) || 0);
      if (present > 0) g.presentByDate.set(date, (g.presentByDate.get(date) ?? 0) + present);
    }
    const workers = Array.from(guards.values()).filter((g) => g.worked > 0);
    if (!workers.length) continue;

    // Better claim first: more Sundays/days, then regular over reliever, then more worked, then id.
    const better = (a: Guard, b: Guard, av: number, bv: number) =>
      av !== bv ? av > bv : a.reliever !== b.reliever ? !a.reliever : a.worked !== b.worked ? a.worked > b.worked : a.id < b.id;

    // A Sunday belongs to the guards who covered that week — one per post: most worked days
    // Mon–Sat before it, else the Mon–Sat after it (ties: regular first).
    const ownersOf = (sunday: string): Guard[] => {
      for (const dir of [-1, 1]) {
        const ranked = workers
          .map((g) => {
            let days = 0;
            for (let i = 1; i <= 6; i++) {
              const d = addDays(sunday, dir * i);
              if (inPeriod.has(d) && (g.byDate.get(d) ?? 0) > 0) days += 1;
            }
            return { g, days };
          })
          .filter((x) => x.days > 0)
          .sort((a, b) => (better(a.g, b.g, a.days, b.days) ? -1 : 1));
        if (ranked.length) return ranked.slice(0, posts).map((x) => x.g);
      }
      return [];
    };

    // Sundays each guard may be credited for: owned, and not already worked by them.
    const owned = new Map<string, string[]>();
    for (const s of sundays) {
      // A Sunday on which every post was worked is not a weekly off to credit (owner 22-Dec).
      if (workers.filter((w) => (w.byDate.get(s) ?? 0) > 0).length >= posts) continue;
      for (const g of ownersOf(s)) {
        if ((g.byDate.get(s) ?? 0) > 0) continue;
        const list = owned.get(g.id) ?? [];
        list.push(s);
        owned.set(g.id, list);
      }
    }
    // How much of the month the posts were covered (owner 22-Dec, CLI4311): each working day at
    // most once per post, and a Sunday only when the guard whose weekly off it is worked it. A
    // second person on the same day, someone covering a weekly off, or OT is extra duty — it
    // never uses up the post's Sunday credit; an absence still does.
    // A worked weekly off (WO + OT) is overtime, not the Sunday as P: only a Present mark counts
    // (a reliever's work is all Extra Duty, so any duty counts for him).
    const sundayWorked = (g: Guard, d: string) => ((g.reliever ? g.byDate : g.presentByDate).get(d) ?? 0) > 0;
    let covered = 0;
    for (const d of dates) {
      if (isSunday(d)) {
        let own = 0;
        for (const g of ownersOf(d)) own += sundayWorked(g, d) ? 1 : 0;
        covered += Math.min(posts, own);
      } else {
        let day = 0;
        for (const g of workers) day += Math.min(1, g.byDate.get(d) ?? 0);
        covered += Math.min(posts, day);
      }
    }
    let credits = Math.min(perPost * posts, Math.floor(base * posts - covered + 1e-9));
    if (credits <= 0) continue;

    // A guard who worked a Sunday as P has had his Sunday as P (shown teal) — unless he took a
    // weekly off on another day instead (rotating offs, e.g. Saturday off, Sunday worked); then
    // that weekly off is the day credited.
    const limit = new Map<string, number>();
    for (const g of workers) {
      let ownWorked = 0;
      for (const sd of sundays) if (sundayWorked(g, sd)) ownWorked += 1;
      const swaps = dates.filter((d) => !isSunday(d) && g.offMarks.has(d) && !(g.byDate.get(d) ?? 0));
      limit.set(g.id, Math.max(0, perPost - Math.max(0, ownWorked - swaps.length)));
      if (swaps.length) owned.set(g.id, [...(owned.get(g.id) ?? []), ...swaps]);
    }
    for (const [id, list] of owned) if (!limit.get(id)) owned.delete(id);

    // Each post earns its own credits: one guard never takes more than the per-post shortfall
    // while another guard on the role still has a covered Sunday.
    const given = new Map<string, number>();

    while (credits > 0) {
      let pick: Guard | null = null;
      const anyUnderShare = workers.some((g) => (owned.get(g.id)?.length ?? 0) > 0 && (given.get(g.id) ?? 0) < perPost);
      for (const g of workers) {
        const left = owned.get(g.id)?.length ?? 0;
        if (!left || (given.get(g.id) ?? 0) >= (limit.get(g.id) ?? 0)) continue;
        if (anyUnderShare && (given.get(g.id) ?? 0) >= perPost) continue;
        if (!pick || better(g, pick, left, owned.get(pick.id)!.length)) pick = g;
      }
      if (!pick) break;
      given.set(pick.id, (given.get(pick.id) ?? 0) + 1);
      const date = owned.get(pick.id)!.shift()!;
      out.push({ candidateId: pick.id, designationId, date, extraDuty: pick.reliever });
      credits -= 1;
    }
  }
  return out;
}

/**
 * The entries with the credits added: a regular guard's credited Sunday becomes a Present day on
 * his line (replacing an off mark saved there, e.g. WO, so a date is never counted twice); a
 * reliever's credit is one Extra Duty on his reliever line. Returns new arrays; inputs untouched.
 */
export function withWeeklyOffCredits<E extends TopUpEntry>(
  entries: E[],
  credits: WeeklyOffCredit[],
  presentCode = "P",
): E[] {
  if (!credits.length) return entries;
  const key = (cid: string, did: string | null | undefined, date: string) => `${cid}|${did ?? ""}|${date}`;
  const regular = new Set(credits.filter((c) => !c.extraDuty).map((c) => key(c.candidateId, c.designationId, c.date)));
  // A template line (shift, reliever flag) per guard and role, taken from their saved entries.
  const lineOf = new Map<string, E>();
  for (const e of entries) {
    const k = `${e.candidate_id}|${e.designation_id ?? ""}`;
    const cur = lineOf.get(k);
    if (!cur || (cur.is_reliever && !e.is_reliever)) lineOf.set(k, e);
  }
  const kept = entries.filter(
    (e) => !(regular.has(key(e.candidate_id, e.designation_id, String(e.entry_date).slice(0, 10))) && !e.is_reliever),
  );
  const added = credits.map((c) => {
    const t = lineOf.get(`${c.candidateId}|${c.designationId ?? ""}`);
    return {
      ...(t ?? {}),
      candidate_id: c.candidateId,
      designation_id: c.designationId,
      entry_date: c.date,
      code: c.extraDuty ? "" : presentCode,
      ot_hours: c.extraDuty ? 1 : 0,
      is_reliever: c.extraDuty ? true : false,
      shift_hours: t?.shift_hours ?? null,
      id: `${WEEKLY_OFF_CREDIT}:${c.candidateId}:${c.date}`,
      source: WEEKLY_OFF_CREDIT,
    } as unknown as E;
  });
  return [...kept, ...added];
}

/** Code to credit a regular guard's Sunday with: "P" when it exists, else the first full present code. */
export function presentCodeFor(codes: TopUpCode[]): string {
  if (codes.some((c) => c.code === "P")) return "P";
  const full = codes.find((c) => c.counts_as_present && (c.day_value == null || Number(c.day_value) === 1));
  return full?.code ?? "P";
}

type DayBaseRow = { id?: unknown; fixed_days?: unknown; weekly_off_top_up?: unknown; method?: unknown };

/**
 * Duties a post is worth in this period for a top-up days choice. "Days minus N" (method
 * actual_minus_days, owner 22-Dec for L&T: 30 → 26, 31 → 27) uses the period's own length; a fixed
 * choice uses its fixed days. A period with a 5th Sunday then has one Sunday short, credited as P.
 */
export function topUpBaseFor(method: unknown, fixedDays: unknown, periodDays: number): number {
  const n = Number(fixedDays) || 0;
  if (String(method ?? "") === "actual_minus_days") return periodDays > 0 ? Math.max(0, periodDays - n) : 0;
  return n;
}
type ResourceRow = { designation_id?: unknown; quantity?: unknown } & Record<string, unknown>;

/**
 * Roles of one site whose days choice is a Sunday top-up, from the contract lines in force and the
 * days master (payroll_day_bases for payroll, billing_day_bases for invoices). Posts per role =
 * summed contract quantity (several shift lines of one role add up).
 */
export function topUpRoles(
  resources: ResourceRow[],
  dayBases: DayBaseRow[],
  dayBaseColumn: "payroll_day_base_id" | "billing_day_base_id",
  periodDays = 0,
): Map<string, TopUpRole> {
  const flagged = new Map<string, number>();
  for (const b of dayBases) {
    if (!b || b.weekly_off_top_up !== true) continue;
    const base = topUpBaseFor(b.method, b.fixed_days, periodDays);
    if (base > 0) flagged.set(String(b.id), base);
  }
  const roles = new Map<string, TopUpRole>();
  if (!flagged.size) return roles;
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    const base = flagged.get(String(r[dayBaseColumn] ?? ""));
    if (!did || base == null) continue;
    const cur = roles.get(did);
    roles.set(did, { base, posts: (cur?.posts ?? 0) + Math.max(0, Number(r.quantity) || 0) });
  }
  for (const [did, r] of roles) if (r.posts < 1) roles.set(did, { ...r, posts: 1 });
  return roles;
}

export type NotCountedDay = {
  candidateId: string;
  designationId: string | null;
  date: string;
  /** Present duty moved to Extra Duty (1 = a whole day, 0.5 = a half day). */
  days: number;
  /** Always false now: the moved duty was a Present day (kept for callers that read it). */
  extraDuty: boolean;
};

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Duty above the fixed days is paid and billed as Extra Duty (OT) — owner 22-Dec (second rule,
 * replacing "neither paid nor billed"): a guard's Present days on a role stop at `base` (26); each
 * Present day above it becomes Extra Duty on the same line (latest days first), so payroll pays it at
 * the role's ED rate and the invoice bills it at the ED rate. OT already marked (OT row, reliever
 * Extra Duty, double shifts) is never touched and always counts. The saved muster is not changed —
 * only what the engines count. Returns the entries with those days moved, and the list of moved days
 * so payroll / invoice / sheet can show "N above 26 → OT".
 */
export function dropAboveFixedDays<E extends TopUpEntry>(
  entries: E[],
  opts: { periodDates: string[]; codes: TopUpCode[]; roles: Map<string, TopUpRole> },
): { entries: E[]; notCounted: NotCountedDay[] } {
  const codes = new Map(opts.codes.map((c) => [String(c.code).trim(), c]));
  const inPeriod = new Set(opts.periodDates);
  const presentOf = (e: TopUpEntry) => {
    const c = codes.get(String(e.code ?? "").trim());
    return c && c.counts_as_present ? (c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value)) : 0;
  };
  // Work on copies of the rows we may change.
  const out = entries.map((e) => ({ ...e }));
  const moved: NotCountedDay[] = [];
  const toExtraDuty = (e: E) => {
    const v = presentOf(e);
    moved.push({ candidateId: e.candidate_id, designationId: e.designation_id ?? null, date: e.entry_date, days: v, extraDuty: false });
    (e as TopUpEntry).code = "";
    (e as TopUpEntry).ot_hours = r4((Number(e.ot_hours) || 0) + v);
    return v;
  };
  const latestFirst = (a: E, b: E) => (a.entry_date < b.entry_date ? 1 : a.entry_date > b.entry_date ? -1 : 0);

  for (const [did, role] of opts.roles) {
    const mine = out.filter((e) => (e.designation_id ?? null) === did && inPeriod.has(e.entry_date));
    if (!mine.length) continue;
    // Each guard's Present days stop at base; the days above become Extra Duty.
    const byGuard = new Map<string, E[]>();
    for (const e of mine) if (presentOf(e) > 0) (byGuard.get(e.candidate_id) ?? byGuard.set(e.candidate_id, []).get(e.candidate_id)!).push(e);
    for (const list of byGuard.values()) {
      let present = list.reduce((a, e) => a + presentOf(e), 0);
      for (const e of [...list].sort(latestFirst)) {
        if (present - presentOf(e) < role.base - 1e-9) break;
        present -= toExtraDuty(e);
      }
    }
  }
  if (!moved.length) return { entries, notCounted: moved };
  return { entries: out as E[], notCounted: moved };
}

/** One call for engines and pages: Present days above the fixed days moved to Extra Duty, then Sunday credits added. */
export function applyWeeklyOffTopUp<E extends TopUpEntry>(
  entries: E[],
  opts: {
    periodDates: string[];
    codes: TopUpCode[];
    resources: ResourceRow[];
    dayBases: DayBaseRow[];
    dayBaseColumn: "payroll_day_base_id" | "billing_day_base_id";
  },
): { entries: E[]; credits: WeeklyOffCredit[]; notCounted: NotCountedDay[]; changed: boolean } {
  const roles = topUpRoles(opts.resources, opts.dayBases, opts.dayBaseColumn, opts.periodDates.length);
  if (!roles.size) return { entries, credits: [], notCounted: [], changed: false };
  const dropped = dropAboveFixedDays(entries, { periodDates: opts.periodDates, codes: opts.codes, roles });
  const credits = weeklyOffCredits({ entries: dropped.entries, periodDates: opts.periodDates, codes: opts.codes, roles });
  return {
    entries: credits.length ? withWeeklyOffCredits(dropped.entries, credits, presentCodeFor(opts.codes)) : dropped.entries,
    credits,
    notCounted: dropped.notCounted,
    changed: credits.length > 0 || dropped.notCounted.length > 0,
  };
}

/** Duty moved to Extra Duty per guard line (candidate|designation), for payroll / invoice rows. */
export function notCountedByLine(list: NotCountedDay[]): Map<string, { days: number; dates: string[] }> {
  const m = new Map<string, { days: number; dates: string[] }>();
  for (const d of list) {
    const k = `${d.candidateId}|${d.designationId ?? ""}`;
    const cur = m.get(k) ?? { days: 0, dates: [] };
    cur.days = r4(cur.days + d.days);
    if (!cur.dates.includes(d.date)) cur.dates.push(d.date);
    m.set(k, cur);
  }
  return m;
}
