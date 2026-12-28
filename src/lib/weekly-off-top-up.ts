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

/**
 * The codes as the site counts them: a PH mark is worth the site's PH day value (0 when the client has
 * paid holidays switched off), so the Sunday rules never treat an unpaid PH as a duty — the 5th Sunday
 * then lands on that Sunday instead (owner 23-Dec, L&T PH on 20-Dec). Null = the PH code's own value.
 */
export function codesWithPhValue<C extends TopUpCode>(codes: C[], phDayValue: number | null | undefined): C[] {
  if (phDayValue == null || Number.isNaN(Number(phDayValue))) return codes;
  return codes.map((c) => (String(c.code).toUpperCase() === "PH" ? { ...c, day_value: Number(phDayValue) } : c));
}

export type TopUpRole = {
  /** Duties a post is worth in the month (the days choice's fixed days, 26). */
  base: number;
  /** Posts on the contract for this role (contract quantity), at least 1. */
  posts: number;
  /**
   * Posts per duty length when the contract has this role at more than one length (owner 23-Dec,
   * L&T Koramangala: Security Guard 8h × 5 + 12h × 1). Each length is filled and capped on its own
   * (8h: 5 × 26, 12h: 1 × 26) — one length never borrows another's days.
   */
  postsByShift?: Record<string, number>;
  /**
   * "Days minus N — 5th Sunday as P" (method actual_minus_days): the client's MIS rule (owner 23-Dec,
   * L&T December MIS) — see `fillPostsFirst`. Off = the older Fixed 26 rule.
   */
  fillPosts?: boolean;
  /**
   * Invoice only (owner 23-Dec): the post's days are filled by the guards in turn (regular first) —
   * a second guard's Present days beyond the post's days are billed as OT. Payroll / the sheet leave it
   * off (each guard on his own). Marked OT is never turned into a regular duty, in either.
   */
  sharedPosts?: boolean;
  /**
   * Contract switch "Main invoice = days × deployment, rest OT" (`client_contracts.invoice_main_fills_posts`,
   * owner 23-Dec, L&T): invoice only, with `sharedPosts`. The posts (base × quantity) are filled from every
   * duty worked on the role — Present, PH, a reliever's or marked OT — regular guard first; only what is
   * left over is billed as OT. The 5th Sunday goes to the post when all its working days were covered.
   */
  otAsPresent?: boolean;
  /** Days choice without a Sunday rule (contract option on any billing days): posts are filled, no Sunday is added. */
  noSundayCredit?: boolean;
  /** The deployment number came from the contract option: half days are split so the post fills exactly. */
  splitHalf?: boolean;
};

export type WeeklyOffCredit = {
  candidateId: string;
  designationId: string | null;
  date: string;
  /** true = paid / billed as Extra Duty (reliever), false = a Present day (regular guard). */
  extraDuty: boolean;
  /** Duty length of the post that earned it (role at several lengths) — the credit lands on that line. */
  shiftHours?: number | null;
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
 * his line (replacing an off mark saved there, e.g. WO; OT worked on that Sunday stays OT); a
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
    for (const k of [`${e.candidate_id}|${e.designation_id ?? ""}`, `${e.candidate_id}|${e.designation_id ?? ""}|${Number(e.shift_hours) || ""}`]) {
      const cur = lineOf.get(k);
      if (!cur || (cur.is_reliever && !e.is_reliever)) lineOf.set(k, e);
    }
  }
  const otKept = new Map<string, number>();
  const kept = entries.filter((e) => {
    const k = key(e.candidate_id, e.designation_id, String(e.entry_date).slice(0, 10));
    if (!regular.has(k) || e.is_reliever) return true;
    otKept.set(k, (otKept.get(k) ?? 0) + (Number(e.ot_hours) || 0));
    return false;
  });
  const added = credits.map((c) => {
    const t =
      (c.shiftHours ? lineOf.get(`${c.candidateId}|${c.designationId ?? ""}|${c.shiftHours}`) : undefined) ??
      lineOf.get(`${c.candidateId}|${c.designationId ?? ""}`);
    return {
      ...(t ?? {}),
      candidate_id: c.candidateId,
      designation_id: c.designationId,
      entry_date: c.date,
      code: c.extraDuty ? "" : presentCode,
      ot_hours: c.extraDuty ? 1 : otKept.get(key(c.candidateId, c.designationId, c.date)) ?? 0,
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
/**
 * Duties one post is worth in the period for any billing days choice (contract option "days × deployment
 * first" from a date). Whole duties only: an average such as 30.4166 gives 30; never above the period.
 */
export function postDaysFor(b: Record<string, unknown>, periodDates: string[]): number {
  const n = periodDates.length, fixed = Number(b.fixed_days) || 0;
  const weekday = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay();
  const inc = Array.isArray(b.included_weekdays) ? (b.included_weekdays as unknown[]).map(Number) : null;
  const days =
    b.method === "actual_days" ? n
    : b.method === "actual_minus_days" ? n - fixed
    : b.method === "actual_minus_weekly_off" ? periodDates.filter((d) => weekday(d) !== (Number(b.weekly_off_day) || 0)).length
    : b.method === "custom_weekdays" ? (inc?.length ? periodDates.filter((d) => inc.includes(weekday(d))).length : 0)
    : b.method === "fixed_annual_average" ? (fixed || 30.4166)
    : fixed;
  return Math.max(0, Math.min(n, Math.floor(days + 1e-9)));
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
  /** `anyDaysDates`: the period's dates when the contract fills posts on every billing days choice. */
  opts: { mainFillsPosts?: boolean; anyDaysDates?: string[]; /** Duties per deployed person chosen on the contract; null = each designation's billing days. */ perPost?: number | null } = {},
): Map<string, TopUpRole> {
  const flagged = new Map<string, number>();
  const anyDays = opts.mainFillsPosts && dayBaseColumn === "billing_day_base_id" ? opts.anyDaysDates : undefined;
  const noSunday = new Set<string>();
  for (const b of dayBases) {
    if (!b || b.weekly_off_top_up !== true) continue;
    const base = topUpBaseFor(b.method, b.fixed_days, periodDays);
    if (base > 0) flagged.set(String(b.id), base);
  }
  const fill = new Set<string>();
  for (const b of dayBases) if (b && b.weekly_off_top_up === true && String(b.method ?? "") === "actual_minus_days") fill.add(String(b.id));
  if (anyDays) {
    for (const b of dayBases) {
      if (!b) continue;
      const id = String(b.id);
      fill.add(id);
      if (flagged.has(id) && (opts.perPost == null || opts.perPost === flagged.get(id))) continue;
      const base = opts.perPost ?? postDaysFor(b as Record<string, unknown>, anyDays);
      if (base > 0) { flagged.set(id, base); noSunday.add(id); }
    }
  }
  const roles = new Map<string, TopUpRole>();
  if (!flagged.size) return roles;
  for (const r of resources) {
    const did = String(r.designation_id ?? "");
    const base = flagged.get(String(r[dayBaseColumn] ?? ""));
    if (!did || base == null) continue;
    const cur = roles.get(did);
    const fillPosts = Boolean(cur?.fillPosts) || fill.has(String(r[dayBaseColumn] ?? ""));
    const sh = Number(r.shift_hours);
    const byShift = { ...(cur?.postsByShift ?? {}) };
    if (Number.isFinite(sh) && sh > 0) byShift[String(sh)] = (byShift[String(sh)] ?? 0) + Math.max(0, Number(r.quantity) || 0);
    // OT marked on the sheet is never counted as a regular duty — not in payroll, not on the invoice (owner 23-Dec).
    roles.set(did, { base, posts: (cur?.posts ?? 0) + Math.max(0, Number(r.quantity) || 0), ...(Object.keys(byShift).length ? { postsByShift: byShift } : {}), ...(fillPosts ? { fillPosts: true } : {}), ...(dayBaseColumn === "billing_day_base_id" && fillPosts ? { sharedPosts: true } : {}), ...(dayBaseColumn === "billing_day_base_id" && fillPosts && opts.mainFillsPosts ? { otAsPresent: true } : {}), ...(noSunday.has(String(r[dayBaseColumn] ?? "")) ? { noSundayCredit: true, splitHalf: true } : {}) });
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

/**
 * Client MIS rule for "Days minus N — 5th Sunday as P" roles (owner 23-Dec, from L&T's own December
 * MIS: 366 rows, every site): a post is worth `base` duties (period days − 4). Per role:
 *
 *  1. Each guard's duties = Present + PH + Extra Duty on the role (a worked weekly off, an OT row or
 *     a reliever day are all duties).
 *  2. The 5th Sunday is credited only to a regular guard who was on the post the whole period — every
 *     day other than Sundays worked or a weekly off, no absence, no undeployed day — and only to bring
 *     his Present days up to `base`: a PH-marked Sunday fills it; a worked weekly off or a second shift
 *     is OT and does not (25 P + 3 OT = 26 + 3 OT). The Sunday is ADDED, never taken from his OT (owner
 *     28-Dec, CLI4509): a guard who worked all 5 Sundays as OT gets 26 P + 5 OT, not 26 + 4.
 *  3. The posts' `base` × posts working days are filled guard by guard — regular first, then most
 *     duties — each guard at most `base`; every duty beyond that is Extra Duty (OT), whoever worked it.
 *
 * Realised on copies of the entries only (the saved muster is never changed): Present above a guard's
 * working days moves to Extra Duty (latest first, listed in `notCounted`); Extra Duty that falls
 * inside his working days becomes Present (earliest first, listed in `asPresent`): an OT-only day
 * gets the Present code; a second duty on a worked day is placed on one of his free days (weekly off
 * first). Credits are returned like `weeklyOffCredits`.
 */
export function fillPostsFirst<E extends TopUpEntry>(
  entries: E[],
  opts: { periodDates: string[]; codes: TopUpCode[]; roles: Map<string, TopUpRole>; presentCode?: string },
): { entries: E[]; credits: WeeklyOffCredit[]; notCounted: NotCountedDay[]; asPresent: NotCountedDay[] } {
  const codes = new Map(opts.codes.map((c) => [String(c.code).trim(), c]));
  const dates = opts.periodDates.map((d) => d.slice(0, 10));
  const inPeriod = new Set(dates);
  const sundays = dates.filter(isSunday);
  const workingDays = dates.length - sundays.length;
  const presentCode = opts.presentCode ?? presentCodeFor(opts.codes);
  const codeOf = (e: TopUpEntry) => String(e.code ?? "").trim();
  const presentOf = (e: TopUpEntry) => {
    const c = codes.get(codeOf(e));
    return c && c.counts_as_present ? (c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value)) : 0;
  };
  const phOf = (e: TopUpEntry) => {
    if (codeOf(e).toUpperCase() !== "PH") return 0;
    const c = codes.get(codeOf(e));
    return c?.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value);
  };
  const otOf = (e: TopUpEntry) => Number(e.ot_hours) || 0;
  const out: E[] = entries.map((e) => ({ ...e }));
  const added: E[] = [];
  const credits: WeeklyOffCredit[] = [];
  const notCounted: NotCountedDay[] = [];
  const asPresent: NotCountedDay[] = [];
  const latestFirst = (a: E, b: E) => (a.entry_date < b.entry_date ? 1 : a.entry_date > b.entry_date ? -1 : 0);

  for (const [did, role] of opts.roles) {
    if (!role.fillPosts) continue;
    const base = Number(role.base) || 0;
    if (base <= 0) continue;
    // One pool per duty length when the role has several (8h posts and 12h posts are capped apart).
    const shiftPosts = Object.entries(role.postsByShift ?? {}).filter(([, n]) => n > 0);
    const pools: { shift: number | null; posts: number }[] =
      shiftPosts.length > 1 ? shiftPosts.map(([sh, n]) => ({ shift: Number(sh), posts: n })) : [{ shift: null, posts: Number(role.posts) || 1 }];
    const mainShift = pools.reduce((a, b) => (b.posts > a.posts ? b : a)).shift;
    const shiftOfEntry = (e: TopUpEntry) => {
      const sh = Number(e.shift_hours);
      return pools.some((p) => p.shift === sh) ? sh : mainShift;
    };
    for (const pool of pools) {
    const belongs = (e: TopUpEntry) => (e.designation_id ?? null) === did && (pool.shift == null || shiftOfEntry(e) === pool.shift);
    const posts = Math.max(1, Math.round(Number(pool.posts) || 1));
    const perPost = role.noSundayCredit ? 0 : Math.max(0, base - workingDays);
    type G = { id: string; list: E[]; present: number; ph: number; ot: number; days: number; regular: boolean; duty: Set<string>; off: Set<string> };
    const guards = new Map<string, G>();
    for (const e of out) {
      if (!belongs(e)) continue;
      const date = String(e.entry_date).slice(0, 10);
      if (!inPeriod.has(date)) continue;
      const g = guards.get(e.candidate_id) ?? { id: e.candidate_id, list: [], present: 0, ph: 0, ot: 0, days: 0, regular: false, duty: new Set<string>(), off: new Set<string>() };
      guards.set(e.candidate_id, g);
      g.list.push(e);
      const p = presentOf(e), h = phOf(e), o = otOf(e);
      g.present += p; g.ph += h; g.ot += o;
      // Present days (a worked weekly off or a second shift is OT and does not fill the Sunday).
      g.days += p + h;
      if (p + h + o > 0) {
        g.duty.add(date);
        if (!e.is_reliever) g.regular = true;
      } else if (OFF_MARKS.has(codeOf(e).toUpperCase())) g.off.add(date);
    }
    const ranked = Array.from(guards.values())
      .filter((g) => g.present + g.ph + g.ot > 0)
      .sort((a, b) => {
        const da = a.present + a.ph + a.ot, db = b.present + b.ph + b.ot;
        return a.regular !== b.regular ? (a.regular ? -1 : 1) : da !== db ? db - da : a.id < b.id ? -1 : 1;
      });
    let capLeft = base * posts;
    let creditsLeft = perPost * posts;
    const allDuty = role.otAsPresent === true && role.sharedPosts === true;
    const halfCode = role.splitHalf ? opts.codes.find((c) => c.counts_as_present && Number(c.day_value) === 0.5)?.code : undefined;
    let postCovered = false;
    if (allDuty) {
      // The 5th Sunday belongs to the post when every working day had someone on duty (posts per day).
      const onDuty = new Map<string, number>();
      for (const g of guards.values()) for (const d of g.duty) onDuty.set(d, (onDuty.get(d) ?? 0) + 1);
      // Days on duty per post (a Sunday worked in place of a weekday off counts) must reach the working days.
      const postDays = dates.reduce((a, d) => a + Math.min(posts, onDuty.get(d) ?? 0), 0);
      postCovered = postDays >= workingDays * posts - 1e-9;
      // The Sunday only completes the month (owner 28-Dec, CLI4206): the post's regular duties are the days its
      // regular guards were Present (a Sunday too) plus the working days someone else stood in while they were
      // away. Cover on their weekly off is OT and never uses it up (CLI4509: 25 P + 35 OT = 26 + 35).
      const regulars = Array.from(guards.values()).filter((g) => g.regular);
      if (regulars.length) {
        const byDay = new Map<string, number>();
        for (const g of regulars) for (const e of g.list) {
          const v = presentOf(e) + phOf(e), d = String(e.entry_date).slice(0, 10);
          if (v > 0) byDay.set(d, (byDay.get(d) ?? 0) + v);
        }
        const regularDays = dates.reduce((sum, d) => {
          const own = Math.min(posts, byDay.get(d) ?? 0);
          if (isSunday(d)) return sum + own;
          const off = regulars.filter((g) => g.off.has(d)).length;
          return sum + own + Math.min(Math.max(0, posts - own - off), Math.max(0, (onDuty.get(d) ?? 0) - own));
        }, 0);
        // A guard who kept the post all period on his own always has his Sunday, whoever covered his weekly offs.
        const whole = regulars.filter((g) => g.days < base && dates.every((d) => isSunday(d) || g.duty.has(d) || g.off.has(d))).length;
        // Every working day kept by the post's regular guards: the regular guard has one of the 5 Sundays as Present,
        // also when another regular guard worked his missed days (owner 28-Dec, CLI4408: 22 + 1 + 3 = 26, rest OT).
        // Only a Sunday the main guards worked themselves uses it up; the other's Sunday duty and all OT stay OT.
        const kept = dates.every((d) => isSunday(d) || (byDay.get(d) ?? 0) >= posts - 1e-9);
        const mains = new Set(ranked.filter((g) => g.regular).slice(0, posts).map((g) => g.id));
        const mainSundays = new Map<string, number>();
        for (const g of regulars) if (mains.has(g.id)) for (const e of g.list) {
          const d = String(e.entry_date).slice(0, 10);
          if (isSunday(d)) mainSundays.set(d, (mainSundays.get(d) ?? 0) + presentOf(e) + phOf(e));
        }
        const keptDays = dates.reduce((sum, d) => sum + Math.min(posts, (isSunday(d) ? mainSundays : byDay).get(d) ?? 0), 0);
        // A working day no regular guard kept is made good first by the post's other duties (a second duty, a worked
        // weekly off, a stand-in's night): the Sunday completes the month only when all of them still leave it
        // short (owner 28-Dec, L&T's revised MIS; CLI4206 stays at 3 OT).
        const allDuties = ranked.reduce((sum, g) => sum + g.present + g.ph + g.ot, 0);
        const used = kept ? keptDays : Math.max(regularDays, allDuties);
        creditsLeft = Math.min(creditsLeft, Math.max(whole * perPost, Math.floor(base * posts - used + 1e-9)));
      }
    }
    for (const g of ranked) {
      // Payroll / attendance sheet (owner 23-Dec): every guard is paid on his own — his Present days
      // stay Present up to the post's days, the rest is OT. Only the invoice fills the posts in turn.
      if (!role.sharedPosts) { capLeft = base; creditsLeft = perPost; }
      const duties = g.present + g.ph + g.ot;
      const wholePeriod = g.regular && dates.every((d) => isSunday(d) || g.duty.has(d) || g.off.has(d));
      let credit = 0;
      // The 5th Sunday tops up days on duty only: a PH or a worked weekly off fills it, a second shift does not.
      // With the contract switch the post earns it when all its working days were covered (checked above).
      if ((wholePeriod || (allDuty && postCovered && (g.regular || ranked[0] === g))) && creditsLeft > 0) {
        // Any Sunday not marked Present (or a swapped weekly off) can carry the credit; OT worked on it stays OT.
        const worked = new Set(g.list.filter((e) => presentOf(e) + phOf(e) > 0).map((e) => String(e.entry_date).slice(0, 10)));
        const free = sundays.filter((d) => !worked.has(d)).length + dates.filter((d) => !isSunday(d) && g.off.has(d) && !worked.has(d)).length;
        // The Sunday tops up Present days (his own OT stays OT on top of it).
        const room = allDuty ? Math.min(base, capLeft) - g.days : base - g.days;
        credit = Math.min(perPost, creditsLeft, free, Math.max(0, Math.floor(room + 1e-9)));
      }
      // Only Present / PH days (and the 5th Sunday) fill the post — marked OT never does (owner 23-Dec),
      // unless the contract bills the main invoice as days × deployment (then every duty fills it first).
      const work = Math.max(0, Math.min(g.present + g.ph + credit + (allDuty ? g.ot : 0), base, capLeft));
      capLeft -= work;
      const targetPresent = Math.max(0, Math.min(g.present, work - g.ph - credit));
      let toPresent = allDuty ? r4(Math.max(0, work - g.ph - credit - targetPresent)) : 0;
      let present = g.present;
      if (present > targetPresent + 1e-9) {
        for (const e of [...g.list].sort(latestFirst)) {
          const v = presentOf(e);
          if (v <= 0) continue;
          if (present - v < targetPresent - 1e-9) {
            // Half a day left over: this duty is half regular, half OT, so the post fills exactly.
            if (halfCode && v === 1 && Math.abs(present - targetPresent - 0.5) < 1e-9) {
              notCounted.push({ candidateId: g.id, designationId: did, date: e.entry_date, days: 0.5, extraDuty: false });
              (e as TopUpEntry).code = halfCode;
              (e as TopUpEntry).ot_hours = r4(otOf(e) + 0.5);
              present = r4(present - 0.5);
              break;
            }
            continue;
          }
          notCounted.push({ candidateId: g.id, designationId: did, date: e.entry_date, days: v, extraDuty: false });
          (e as TopUpEntry).code = "";
          (e as TopUpEntry).ot_hours = r4(otOf(e) + v);
          present = r4(present - v);
          if (present <= targetPresent + 1e-9) break;
        }
      }
      if (toPresent > 0) {
        // OT that fills the post becomes Present on copies only: an OT-only day takes the Present code;
        // a second duty on a worked day is placed on one of his free days (weekly off / blank first).
        const busy = new Set(g.list.filter((e) => presentOf(e) + phOf(e) > 0).map((e) => String(e.entry_date).slice(0, 10)));
        // Plain free weekdays first — weekly offs and Sundays stay free for the 5th Sunday credit.
        const freeDays = [...dates.filter((d) => !isSunday(d) && !g.off.has(d)), ...dates.filter((d) => !isSunday(d) && g.off.has(d)), ...sundays].filter((d) => !busy.has(d) && !g.duty.has(d));
        for (const e of [...g.list].sort((a, b) => (a.entry_date < b.entry_date ? -1 : a.entry_date > b.entry_date ? 1 : 0))) {
          if (toPresent < 1 - 1e-9) break;
          const o = otOf(e);
          if (o < 1 - 1e-9) continue;
          const date = String(e.entry_date).slice(0, 10);
          if (presentOf(e) + phOf(e) <= 0) {
            (e as TopUpEntry).code = presentCode;
            (e as TopUpEntry).ot_hours = r4(o - 1);
            // A reliever's day that fills the post is a regular duty on the main invoice.
            if (r4(o - 1) <= 0) (e as TopUpEntry).is_reliever = false;
            busy.add(date);
          } else {
            const free = freeDays.find((d) => !busy.has(d));
            if (!free) continue;
            busy.add(free);
            (e as TopUpEntry).ot_hours = r4(o - 1);
            added.push({ ...e, id: `main_fill:${g.id}:${free}`, entry_date: free, code: presentCode, ot_hours: 0, is_reliever: false } as E);
          }
          asPresent.push({ candidateId: g.id, designationId: did, date: e.entry_date, days: 1, extraDuty: true });
          toPresent = r4(toPresent - 1);
        }
        // Half a day still missing: half of one more OT duty fills it, its other half stays OT.
        if (halfCode && Math.abs(toPresent - 0.5) < 1e-9) {
          const e = g.list.find((x) => otOf(x) >= 0.5 - 1e-9 && presentOf(x) + phOf(x) <= 0);
          if (e) {
            (e as TopUpEntry).code = halfCode;
            (e as TopUpEntry).ot_hours = r4(otOf(e) - 0.5);
            asPresent.push({ candidateId: g.id, designationId: did, date: e.entry_date, days: 0.5, extraDuty: true });
          }
        }
      }
      if (credit > 0) {
        const taken = new Set<string>();
        for (const e of [...g.list, ...added.filter((a) => a.candidate_id === g.id && belongs(a))])
          if (presentOf(e) + phOf(e) + otOf(e) > 0) taken.add(String(e.entry_date).slice(0, 10));
        const present = new Set<string>();
        for (const e of [...g.list, ...added.filter((a) => a.candidate_id === g.id && belongs(a))])
          if (presentOf(e) + phOf(e) > 0) present.add(String(e.entry_date).slice(0, 10));
        const days = [...sundays.filter((d) => !taken.has(d)), ...dates.filter((d) => !isSunday(d) && g.off.has(d) && !taken.has(d)), ...sundays.filter((d) => taken.has(d) && !present.has(d))];
        for (let i = 0; i < credit && i < days.length; i++) {
          credits.push({ candidateId: g.id, designationId: did, date: days[i], extraDuty: false, ...(pool.shift != null ? { shiftHours: pool.shift } : {}) });
          creditsLeft -= 1;
        }
      }
    }
    }
  }
  return { entries: added.length ? [...out, ...added] : out, credits, notCounted, asPresent };
}

/** Both Sunday rules for a site's roles: Fixed 26 roles (old rule) and Days-minus roles (client MIS rule). */
export function topUpWithRoles<E extends TopUpEntry>(
  entries: E[],
  opts: { periodDates: string[]; codes: TopUpCode[]; roles: Map<string, TopUpRole> },
): { entries: E[]; credits: WeeklyOffCredit[]; notCounted: NotCountedDay[]; asPresent: NotCountedDay[] } {
  const fixed = new Map(Array.from(opts.roles).filter(([, r]) => !r.fillPosts));
  const fill = new Map(Array.from(opts.roles).filter(([, r]) => r.fillPosts));
  let work = entries;
  const credits: WeeklyOffCredit[] = [];
  const notCounted: NotCountedDay[] = [];
  const asPresent: NotCountedDay[] = [];
  if (fill.size) {
    const f = fillPostsFirst(work, { periodDates: opts.periodDates, codes: opts.codes, roles: fill });
    work = f.entries; credits.push(...f.credits); notCounted.push(...f.notCounted); asPresent.push(...f.asPresent);
  }
  if (fixed.size) {
    const dropped = dropAboveFixedDays(work, { periodDates: opts.periodDates, codes: opts.codes, roles: fixed });
    work = dropped.entries; notCounted.push(...dropped.notCounted);
    credits.push(...weeklyOffCredits({ entries: work, periodDates: opts.periodDates, codes: opts.codes, roles: fixed }));
  }
  return {
    entries: credits.length ? withWeeklyOffCredits(work, credits, presentCodeFor(opts.codes)) : work,
    credits,
    notCounted,
    asPresent,
  };
}

/** One call for engines and pages: the site's Sunday-rule roles applied (see `topUpWithRoles`). */
export function applyWeeklyOffTopUp<E extends TopUpEntry>(
  entries: E[],
  opts: {
    periodDates: string[];
    codes: TopUpCode[];
    resources: ResourceRow[];
    dayBases: DayBaseRow[];
    dayBaseColumn: "payroll_day_base_id" | "billing_day_base_id";
    /** Contract switch invoice_main_fills_posts (billing only) — see TopUpRole.otAsPresent. */
    mainFillsPosts?: boolean;
    /** Contract date `invoice_main_fills_from` covers this period: posts are filled on every billing days choice. */
    anyBillingDays?: boolean;
    /** With anyBillingDays: duties per deployed person chosen on the contract (26, 27, full month…). */
    dutiesPerPost?: number | null;
  },
): { entries: E[]; credits: WeeklyOffCredit[]; notCounted: NotCountedDay[]; asPresent: NotCountedDay[]; changed: boolean } {
  const roles = topUpRoles(opts.resources, opts.dayBases, opts.dayBaseColumn, opts.periodDates.length, { mainFillsPosts: opts.mainFillsPosts, ...(opts.anyBillingDays ? { anyDaysDates: opts.periodDates, perPost: opts.dutiesPerPost ?? null } : {}) });
  if (!roles.size) return { entries, credits: [], notCounted: [], asPresent: [], changed: false };
  const r = topUpWithRoles(entries, { periodDates: opts.periodDates, codes: opts.codes, roles });
  return { ...r, changed: r.credits.length > 0 || r.notCounted.length > 0 || r.asPresent.length > 0 || r.entries !== entries };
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
