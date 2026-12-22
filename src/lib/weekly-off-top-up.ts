/**
 * "Fixed 26 — Sunday top-up" (owner 22-Dec, L&T first; any client by picking that Billing / Payroll
 * days choice on a role). A site role's month is worth `base` duties per post (26). When the
 * period has fewer working days (period days − Sundays) than that, Sundays fill the gap:
 *
 *   credits = (base − working days) × posts, never pushing the role's worked duties past base × posts.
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
    type Guard = { id: string; reliever: boolean; worked: number; byDate: Map<string, number> };
    const guards = new Map<string, Guard>();
    let roleWorked = 0;
    for (const e of opts.entries) {
      if (String(e.designation_id ?? "") !== designationId) continue;
      const date = String(e.entry_date).slice(0, 10);
      if (!inPeriod.has(date)) continue;
      const duty = dutyOf(e, codes);
      let g = guards.get(e.candidate_id);
      if (!g) {
        g = { id: e.candidate_id, reliever: true, worked: 0, byDate: new Map() };
        guards.set(e.candidate_id, g);
      }
      if (duty > 0 && !e.is_reliever) g.reliever = false;
      if (duty <= 0) continue;
      g.worked += duty;
      g.byDate.set(date, (g.byDate.get(date) ?? 0) + duty);
      roleWorked += duty;
    }
    const workers = Array.from(guards.values()).filter((g) => g.worked > 0);
    if (!workers.length) continue;

    let credits = Math.min(perPost * posts, Math.floor(base * posts - roleWorked + 1e-9));
    if (credits <= 0) continue;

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
      for (const g of ownersOf(s)) {
        if ((g.byDate.get(s) ?? 0) > 0) continue;
        const list = owned.get(g.id) ?? [];
        list.push(s);
        owned.set(g.id, list);
      }
    }
    // Each post earns its own credits: one guard never takes more than the per-post shortfall
    // while another guard on the role still has a covered Sunday.
    const given = new Map<string, number>();

    while (credits > 0) {
      let pick: Guard | null = null;
      const anyUnderShare = workers.some((g) => (owned.get(g.id)?.length ?? 0) > 0 && (given.get(g.id) ?? 0) < perPost);
      for (const g of workers) {
        const left = owned.get(g.id)?.length ?? 0;
        if (!left) continue;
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

type DayBaseRow = { id?: unknown; fixed_days?: unknown; weekly_off_top_up?: unknown };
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
): Map<string, TopUpRole> {
  const flagged = new Map<string, number>();
  for (const b of dayBases) {
    if (b && b.weekly_off_top_up === true && Number(b.fixed_days) > 0) flagged.set(String(b.id), Number(b.fixed_days));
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
  /** Duty left out (1 = a whole day; part of an Extra Duty when only part was over). */
  days: number;
  /** true = it was Extra Duty (reliever line or OT), false = a Present day. */
  extraDuty: boolean;
};

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Duties above the fixed days are neither paid nor billed (owner 22-Dec: "if he works the 27th day,
 * it only bills for 26 — neither we bill nor we pay"). Per role: each guard's Present days stop at
 * `base`, and the role's duties (Present + reliever Extra Duty) stop at `base × posts`. The latest
 * days go first, reliever days before a regular guard's. A regular guard's OT-row Extra Duty (a
 * double shift on a day he also worked) is not a day and is left alone. Returns the entries with
 * those duties taken out, and the list of what was left out so payroll / invoice / sheet can show it.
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
  const notCounted: NotCountedDay[] = [];
  const takePresent = (e: E) => {
    const v = presentOf(e);
    notCounted.push({ candidateId: e.candidate_id, designationId: e.designation_id ?? null, date: e.entry_date, days: v, extraDuty: false });
    (e as TopUpEntry).code = "";
    return v;
  };
  const takeEd = (e: E, upTo: number) => {
    const ot = Number(e.ot_hours) || 0;
    const v = Math.min(ot, upTo);
    if (v <= 0) return 0;
    notCounted.push({ candidateId: e.candidate_id, designationId: e.designation_id ?? null, date: e.entry_date, days: r4(v), extraDuty: true });
    (e as TopUpEntry).ot_hours = r4(ot - v);
    return v;
  };
  const latestFirst = (a: E, b: E) => (a.entry_date < b.entry_date ? 1 : a.entry_date > b.entry_date ? -1 : 0);

  for (const [did, role] of opts.roles) {
    const mine = out.filter((e) => (e.designation_id ?? null) === did && inPeriod.has(e.entry_date));
    if (!mine.length) continue;
    // 1. Each guard's Present days stop at base.
    const byGuard = new Map<string, E[]>();
    for (const e of mine) if (presentOf(e) > 0) (byGuard.get(e.candidate_id) ?? byGuard.set(e.candidate_id, []).get(e.candidate_id)!).push(e);
    for (const list of byGuard.values()) {
      let present = list.reduce((a, e) => a + presentOf(e), 0);
      for (const e of [...list].sort(latestFirst)) {
        if (present - presentOf(e) < role.base - 1e-9) break;
        present -= takePresent(e);
      }
    }
    // 2. The role's duties stop at base × posts: reliever days first, then regular days, latest first.
    const cap = role.base * Math.max(1, role.posts);
    const relieverEd = mine.filter((e) => e.is_reliever);
    let total = mine.reduce((a, e) => a + presentOf(e) + (e.is_reliever ? Number(e.ot_hours) || 0 : 0), 0);
    if (total <= cap + 1e-9) continue;
    for (const e of [...relieverEd].sort(latestFirst)) {
      if (total <= cap + 1e-9) break;
      if (presentOf(e) > 0 && total - presentOf(e) >= cap - 1e-9) total -= takePresent(e);
      if (total > cap + 1e-9) total -= takeEd(e, total - cap);
    }
    for (const e of mine.filter((x) => !x.is_reliever && presentOf(x) > 0).sort(latestFirst)) {
      if (total - presentOf(e) < cap - 1e-9) break;
      total -= takePresent(e);
    }
  }
  if (!notCounted.length) return { entries, notCounted };
  // Rows left with no code and no Extra Duty are dropped entirely.
  return {
    entries: out.filter((e) => String(e.code ?? "").trim() !== "" || (Number(e.ot_hours) || 0) > 0) as E[],
    notCounted,
  };
}

/** One call for engines and pages: duties above the fixed days left out, then Sunday credits added. */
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
  const roles = topUpRoles(opts.resources, opts.dayBases, opts.dayBaseColumn);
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

/** Not-counted duty per guard line (candidate|designation), for payroll / invoice rows. */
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
