import { describe, expect, it } from "vitest";

import { computeAttendanceTotals } from "./payroll-calc";
import { applyWeeklyOffTopUp, codesWithPhValue, dropAboveFixedDays, topUpRoles, topUpWithRoles, weeklyOffCredits, withWeeklyOffCredits, type TopUpEntry } from "./weekly-off-top-up";

const CODES = [
  { code: "P", counts_as_present: true, is_paid: true, day_value: 1 },
  { code: "HD", counts_as_present: true, is_paid: true, day_value: 0.5 },
  { code: "A", counts_as_present: false, is_paid: false, day_value: 0 },
  { code: "WO", counts_as_present: false, is_paid: false, day_value: 0 },
];
const range = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1))
    out.push(d.toISOString().slice(0, 10));
  return out;
};
const sun = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const ROLE = "guard-role";
const roles = (base = 26, posts = 1) => new Map([[ROLE, { base, posts }]]);
const work = (cid: string, dates: string[], reliever = false): TopUpEntry[] =>
  dates.map((d) => ({ candidate_id: cid, entry_date: d, code: reliever ? "" : "P", ot_hours: reliever ? 1 : 0, designation_id: ROLE, is_reliever: reliever }));
const totalsFor = (cid: string, period: string[], entries: TopUpEntry[]) =>
  computeAttendanceTotals(cid, period, entries.filter((e) => e.candidate_id === cid) as never, CODES);

// 21-Nov-2026 → 20-Dec-2026: 30 days, 5 Sundays → 25 working days.
const DEC = range("2026-11-21", "2026-12-20");
const DEC_WORK = DEC.filter((d) => !sun(d));

describe("Fixed 26 — Sunday top-up", () => {
  it("30-day period with 5 Sundays: a full-month guard gets one Sunday → 26", () => {
    const entries = work("g1", DEC_WORK);
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(1);
    expect(credits[0]!.extraDuty).toBe(false);
    expect(totalsFor("g1", DEC, withWeeklyOffCredits(entries, credits)).pDays).toBe(26);
  });

  it("covers the calendar, not absences: 24 worked + 1 credit = 25", () => {
    const entries = work("g1", DEC_WORK.slice(1));
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(totalsFor("g1", DEC, withWeeklyOffCredits(entries, credits)).pDays).toBe(25);
  });

  it("a WO saved on the credited Sunday is replaced, never counted twice", () => {
    const entries = [...work("g1", DEC_WORK), ...DEC.filter(sun).map((d) => ({ candidate_id: "g1", entry_date: d, code: "WO", ot_hours: 0, designation_id: ROLE, is_reliever: false }))];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    const next = withWeeklyOffCredits(entries, credits);
    expect(next.filter((e) => e.entry_date === credits[0]!.date && e.candidate_id === "g1")).toHaveLength(1);
    expect(totalsFor("g1", DEC, next).pDays).toBe(26);
  });

  it("4-Sunday 31-day and 5-Sunday 31-day periods need no credit", () => {
    const p31a = range("2026-12-21", "2027-01-20"); // 31 days
    const n = p31a.length - p31a.filter(sun).length;
    expect(n).toBeGreaterThanOrEqual(26);
    expect(weeklyOffCredits({ entries: work("g1", p31a.filter((d) => !sun(d))), periodDates: p31a, codes: CODES, roles: roles() })).toHaveLength(0);
  });

  it("24 working days (28-day period, 4 Sundays) → two credits", () => {
    const feb = range("2027-02-01", "2027-02-28");
    const entries = work("g1", feb.filter((d) => !sun(d)));
    const credits = weeklyOffCredits({ entries, periodDates: feb, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(2);
    expect(totalsFor("g1", feb, withWeeklyOffCredits(entries, credits)).pDays).toBe(26);
  });

  it("never pushes the site past 26: a guard who also worked a Sunday gets nothing", () => {
    const entries = work("g1", [...DEC_WORK, DEC.find(sun)!]);
    expect(weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() })).toHaveLength(0);
  });

  it("regular 15 + reliever 10: the credit goes to whoever covered more Sundays", () => {
    // Regular covers the first three weeks, reliever the last two.
    const regDays = DEC_WORK.slice(0, 15);
    const relDays = DEC_WORK.slice(15);
    const entries = [...work("reg", regDays), ...work("rel", relDays, true)];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(1);
    expect(credits[0]!.candidateId).toBe("reg");
    const next = withWeeklyOffCredits(entries, credits);
    expect(totalsFor("reg", DEC, next).pDays).toBe(16);
    expect(totalsFor("rel", DEC, next).otDays).toBe(10);

    // Swap: reliever covers more weeks → reliever's credit is Extra Duty.
    const e2 = [...work("reg", DEC_WORK.slice(0, 7)), ...work("rel", DEC_WORK.slice(7, 25), true)];
    const c2 = weeklyOffCredits({ entries: e2, periodDates: DEC, codes: CODES, roles: roles() });
    expect(c2[0]!.candidateId).toBe("rel");
    expect(c2[0]!.extraDuty).toBe(true);
    expect(totalsFor("rel", DEC, withWeeklyOffCredits(e2, c2)).otDays).toBe(19);
  });

  it("a tie in Sundays goes to the regular guard", () => {
    // Two guards alternate weeks so each covers the same number of Sundays.
    const weeks: string[][] = [];
    let cur: string[] = [];
    for (const d of DEC) { if (sun(d)) { weeks.push(cur); cur = []; } else cur.push(d); }
    weeks.push(cur);
    const reg = weeks.filter((_, i) => i % 2 === 0).flat();
    const rel = weeks.filter((_, i) => i % 2 === 1).flat();
    const entries = [...work("reg", reg), ...work("rel", rel, true)];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(1);
    expect(credits[0]!.candidateId).toBe("reg");
  });

  it("two posts: credits per post, still capped at 26 × posts", () => {
    const entries = [...work("a", DEC_WORK), ...work("b", DEC_WORK)];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles(26, 2) });
    expect(credits).toHaveLength(2);
    expect(new Set(credits.map((c) => c.candidateId))).toEqual(new Set(["a", "b"]));
  });

  it("roles without the top-up are untouched", () => {
    const entries = work("g1", DEC_WORK);
    expect(weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: new Map() })).toHaveLength(0);
  });
});

describe("Fixed 26 — days above 26 count as Extra Duty / OT (owner 22-Dec)", () => {
  // 31-day period with 4 Sundays: 27 working days.
  const JAN = range("2026-12-21", "2027-01-20");
  const JAN_WORK = JAN.filter((d) => !sun(d));

  it("a guard who works 27 days gets 26 Present + 1 Extra Duty (the latest day)", () => {
    expect(JAN_WORK.length).toBe(27);
    const e = work("g", JAN_WORK);
    const r = dropAboveFixedDays(e, { periodDates: JAN, codes: CODES, roles: roles() });
    expect(r.notCounted).toEqual([{ candidateId: "g", designationId: ROLE, date: JAN_WORK[26], days: 1, extraDuty: false }]);
    const t = totalsFor("g", JAN, r.entries);
    expect(t.pDays).toBe(26);
    expect(t.otDays).toBe(1);
    expect(t.tDays).toBe(27);
  });

  it("worked Sundays too: 26 Present, the other 5 days are OT, and no credit is added", () => {
    const e = work("g", JAN);
    const r = applyWeeklyOffTopUp(e, {
      periodDates: JAN,
      codes: CODES,
      resources: [{ designation_id: ROLE, quantity: 1, payroll_day_base_id: "b" }],
      dayBases: [{ id: "b", fixed_days: 26, weekly_off_top_up: true }],
      dayBaseColumn: "payroll_day_base_id",
    });
    expect(r.notCounted.reduce((a, d) => a + d.days, 0)).toBe(5);
    expect(r.credits).toEqual([]);
    const t = totalsFor("g", JAN, r.entries);
    expect(t.pDays).toBe(26);
    expect(t.otDays).toBe(5);
    expect(t.tDays).toBe(31);
  });

  it("OT already marked always counts: regular 26 + reliever 3 keeps the reliever's 3 Extra Duty", () => {
    const e = [...work("reg", JAN_WORK.slice(0, 26)), ...work("rel", JAN_WORK.slice(24, 27), true)];
    const r = dropAboveFixedDays(e, { periodDates: JAN, codes: CODES, roles: roles() });
    expect(r.notCounted).toEqual([]);
    expect(totalsFor("reg", JAN, r.entries).tDays).toBe(26);
    expect(totalsFor("rel", JAN, r.entries).otDays).toBe(3);
  });

  it("a guard's own OT row is kept on top of the 26 Present", () => {
    const e = work("g", JAN_WORK.slice(0, 26)).map((x, i) => (i === 3 ? { ...x, ot_hours: 1 } : x));
    const r = dropAboveFixedDays(e, { periodDates: JAN, codes: CODES, roles: roles() });
    expect(r.notCounted).toEqual([]);
    const t = totalsFor("g", JAN, r.entries);
    expect(t.pDays).toBe(26);
    expect(t.otDays).toBe(1);
  });

  it("two posts: each guard's Present stops at 26, the rest is OT", () => {
    const e = [...work("a", JAN_WORK), ...work("b", JAN_WORK.slice(0, 20))];
    const r = dropAboveFixedDays(e, { periodDates: JAN, codes: CODES, roles: roles(26, 2) });
    expect(totalsFor("a", JAN, r.entries).pDays).toBe(26);
    expect(totalsFor("a", JAN, r.entries).otDays).toBe(1);
    expect(totalsFor("b", JAN, r.entries).tDays).toBe(20);
  });

  it("a short month with 25 working days still gets its Sunday credit after the check", () => {
    const e = work("g", DEC_WORK);
    const r = applyWeeklyOffTopUp(e, {
      periodDates: DEC,
      codes: CODES,
      resources: [{ designation_id: ROLE, quantity: 1, billing_day_base_id: "b" }],
      dayBases: [{ id: "b", fixed_days: 26, weekly_off_top_up: true }],
      dayBaseColumn: "billing_day_base_id",
    });
    expect(r.notCounted).toEqual([]);
    expect(r.credits.length).toBe(1);
    expect(totalsFor("g", DEC, r.entries).tDays).toBe(26);
  });
});

describe("Days minus 4 — 5th Sunday as P (owner 22-Dec, L&T)", () => {
  const MINUS4 = { id: "m4", method: "actual_minus_days", fixed_days: 4, weekly_off_top_up: true };
  const run = (period: string[], entries: TopUpEntry[]) =>
    applyWeeklyOffTopUp(entries, {
      periodDates: period,
      codes: CODES,
      resources: [{ designation_id: ROLE, quantity: 1, payroll_day_base_id: "m4" }],
      dayBases: [MINUS4],
      dayBaseColumn: "payroll_day_base_id",
    });
  const P30_4 = range("2026-09-21", "2026-10-20"); // 30 days, 4 Sundays
  const P31_4 = range("2026-10-21", "2026-11-20"); // 31 days, 4 Sundays
  const P30_5 = DEC; // 30 days, 5 Sundays
  const P31_5 = range("2027-03-21", "2027-04-20"); // 31 days, 5 Sundays

  it("30 days, 4 Sundays: 26 working days = 26 duties, no credit", () => {
    const w = P30_4.filter((d) => !sun(d));
    const r = run(P30_4, work("g", w));
    expect(r.credits).toEqual([]);
    expect(totalsFor("g", P30_4, r.entries)).toMatchObject({ pDays: 26, otDays: 0 });
  });

  it("31 days, 4 Sundays: 27 working days = 27 duties, all Present (no OT)", () => {
    const w = P31_4.filter((d) => !sun(d));
    expect(w.length).toBe(27);
    const r = run(P31_4, work("g", w));
    expect(r.credits).toEqual([]);
    expect(r.notCounted).toEqual([]);
    expect(totalsFor("g", P31_4, r.entries)).toMatchObject({ pDays: 27, otDays: 0 });
  });

  it("30 days, 5 Sundays: 25 worked + 1 Sunday as P = 26", () => {
    const r = run(P30_5, work("g", DEC_WORK));
    expect(r.credits.length).toBe(1);
    expect(totalsFor("g", P30_5, r.entries)).toMatchObject({ pDays: 26, otDays: 0, tDays: 26 });
  });

  it("31 days, 5 Sundays: 26 worked + 1 Sunday as P = 27", () => {
    const w = P31_5.filter((d) => !sun(d));
    expect(w.length).toBe(26);
    const r = run(P31_5, work("g", w));
    expect(r.credits.length).toBe(1);
    expect(totalsFor("g", P31_5, r.entries)).toMatchObject({ pDays: 27, otDays: 0, tDays: 27 });
  });

  it("OT stays OT: worked Sundays in a 30-day month = 26 P + the rest as OT; marked OT kept", () => {
    const e = work("g", P30_4).map((x, i) => (i === 2 ? { ...x, ot_hours: 1 } : x));
    const r = run(P30_4, e);
    expect(r.credits).toEqual([]);
    const t = totalsFor("g", P30_4, r.entries);
    expect(t.pDays).toBe(26);
    expect(t.otDays).toBe(5); // 4 Sundays above 26 + 1 marked OT
  });
});

describe("Sunday credit is not used up by extra cover (owner 22-Dec, CLI4311)", () => {
  it("regular 25 + Sunday cover + same-day extra + reliever OT: the regular still gets 26", () => {
    const sundays = DEC.filter(sun);
    const entries = [
      ...work("reg", DEC_WORK),
      ...work("cover", [sundays[1]!]), // covers the regular's weekly off
      ...work("extra", ["2026-11-30"]), // a second person on a working day
      ...work("rel", ["2026-11-28", sundays[1]!], true), // reliever OT
    ];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(1);
    expect(credits[0]!.candidateId).toBe("reg");
    expect(totalsFor("reg", DEC, withWeeklyOffCredits(entries, credits)).pDays).toBe(26);
  });

  it("an uncovered absence still reduces the credit", () => {
    const entries = [...work("reg", DEC_WORK.slice(1)), ...work("cover", [DEC.filter(sun)[2]!])];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(totalsFor("reg", DEC, withWeeklyOffCredits(entries, credits)).pDays).toBe(25);
  });

  it("a guard who worked a Sunday himself has had his Sunday as P, even with absences", () => {
    const sundays = DEC.filter(sun);
    const entries = [...work("reg", [...DEC_WORK.slice(0, 15), sundays[0]!]), ...work("other", DEC_WORK.slice(15, 18))];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits.filter((c) => c.candidateId === "reg")).toHaveLength(0);
  });

  it("a worked weekly off (WO + OT) is overtime and does not use up the Sunday as P", () => {
    const last = DEC.filter(sun).at(-1)!;
    const entries: TopUpEntry[] = [...work("reg", DEC_WORK), { candidate_id: "reg", entry_date: last, code: "WO", ot_hours: 1, designation_id: ROLE, is_reliever: false }];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(1);
    const t = totalsFor("reg", DEC, withWeeklyOffCredits(entries, credits));
    expect(t.pDays).toBe(26);
  });

  it("rotating weekly off: Sundays worked, Saturdays off → the 5th weekly off counts as P", () => {
    const sats = DEC.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 6).slice(0, 5);
    const worked = DEC.filter((d) => !sats.includes(d));
    const entries: TopUpEntry[] = [...work("reg", worked), ...sats.map((d) => ({ candidate_id: "reg", entry_date: d, code: "WO", ot_hours: 0, designation_id: ROLE, is_reliever: false }))];
    const credits = weeklyOffCredits({ entries, periodDates: DEC, codes: CODES, roles: roles() });
    expect(credits).toHaveLength(1);
    expect(totalsFor("reg", DEC, withWeeklyOffCredits(entries, credits)).pDays).toBe(26);
  });
});


// Client MIS rule for "Days minus 4 — 5th Sunday as P" (owner 23-Dec, L&T December MIS).
describe("Days minus 4 — posts filled first (client MIS rule)", () => {
  const CODES_PH = [...CODES, { code: "PH", counts_as_present: false, is_paid: true, day_value: 1 }];
  // Invoice (billing days): OT inside the post's days is billed as a regular duty.
  const fill = (posts = 1, shared = true) => new Map([[ROLE, { base: 26, posts, fillPosts: true, ...(shared ? { sharedPosts: true } : {}) }]]);
  const SUNDAYS = DEC.filter(sun);
  const e = (cid: string, d: string, code: string, ot = 0, reliever = false): TopUpEntry => ({ candidate_id: cid, entry_date: d, code, ot_hours: ot, designation_id: ROLE, is_reliever: reliever });
  const run = (entries: TopUpEntry[], posts = 1) => topUpWithRoles(entries, { periodDates: DEC, codes: CODES_PH, roles: fill(posts) });
  /** Payroll / attendance sheet: OT is paid as marked. */
  const runPayroll = (entries: TopUpEntry[], posts = 1) => topUpWithRoles(entries, { periodDates: DEC, codes: CODES_PH, roles: fill(posts, false) });
  const tot = (cid: string, entries: TopUpEntry[]) => {
    const t = computeAttendanceTotals(cid, DEC, entries.filter((x) => x.candidate_id === cid) as never, CODES_PH as never);
    return { p: t.pDays + t.phDays, ot: t.otDays };
  };
  const fullMonth = (cid: string, sundayCode = "WO") => [...DEC_WORK.map((d) => e(cid, d, "P")), ...SUNDAYS.map((d) => e(cid, d, sundayCode))];

  it("whole-month guard, 25 P + 5 WO → 26 (the 5th Sunday)", () => {
    const r = run(fullMonth("g1"));
    expect(r.credits).toHaveLength(1);
    expect(tot("g1", r.entries)).toEqual({ p: 26, ot: 0 });
  });

  it("a PH-marked Sunday is that Sunday — never a second credit (sheet says 26)", () => {
    const entries = fullMonth("g1").map((x) => (x.entry_date === "2026-12-20" ? e("g1", x.entry_date, "PH") : x));
    const r = run(entries);
    expect(r.credits).toHaveLength(0);
    expect(tot("g1", r.entries)).toEqual({ p: 26, ot: 0 });
  });

  it("PH switched off at the site (L&T): a PH on the 5th Sunday is worth 0, so that Sunday is credited — still 26 (CLI4298)", () => {
    const off = codesWithPhValue(CODES_PH, 0);
    const entries = fullMonth("g1").map((x) => (x.entry_date === "2026-12-20" ? e("g1", x.entry_date, "PH") : x));
    for (const shared of [true, false]) {
      const r = topUpWithRoles(entries, { periodDates: DEC, codes: off, roles: fill(1, shared) });
      expect(r.credits).toHaveLength(1);
      const t = computeAttendanceTotals("g1", DEC, r.entries.filter((x) => x.candidate_id === "g1") as never, CODES_PH as never, null, null, 0);
      expect({ p: t.pDays + t.phDays, ot: t.otDays }).toEqual({ p: 26, ot: 0 });
    }
    // PH paid at the site: the PH Sunday is the duty, no extra credit.
    expect(topUpWithRoles(entries, { periodDates: DEC, codes: codesWithPhValue(CODES_PH, null), roles: fill(1) }).credits).toHaveLength(0);
  });

  it("no 5th Sunday for a guard not posted the whole month, or with an absence", () => {
    const part = DEC_WORK.slice(0, 19).map((d) => e("g1", d, "P"));
    expect(run(part).credits).toHaveLength(0);
    const absent = fullMonth("g2").map((x) => (x.entry_date === DEC_WORK[4] ? e("g2", x.entry_date, "A") : x));
    const r = run(absent);
    expect(r.credits).toHaveLength(0);
    expect(tot("g2", r.entries)).toEqual({ p: 24, ot: 0 });
  });

  it("25 P + 3 double shifts → 26 + 3 OT (the Sunday still counts)", () => {
    const entries = fullMonth("g1").map((x, i) => (i < 3 ? e("g1", x.entry_date, "P", 1) : x));
    expect(tot("g1", run(entries).entries)).toEqual({ p: 26, ot: 3 });
  });

  it("25 P + every Sunday worked as OT → 26 + 5: the 5th Sunday is added, never taken from the OT (owner 28-Dec, CLI4509)", () => {
    const entries = fullMonth("g1").map((x) => (sun(x.entry_date) ? e("g1", x.entry_date, "WO", 1) : x));
    for (const r of [run(entries), runPayroll(entries)]) {
      expect(r.credits).toHaveLength(1);
      expect(r.asPresent).toHaveLength(0);
      expect(tot("g1", r.entries)).toEqual({ p: 26, ot: 5 });
    }
  });

  it("Sundays marked Present already fill the post: no extra Sunday", () => {
    const r = runPayroll(fullMonth("g1", "P"));
    expect(r.credits).toHaveLength(0);
    expect(tot("g1", r.entries)).toEqual({ p: 26, ot: 4 });
  });

  it("one post: Present days fill 26 regular first, the rest (and all marked OT) is OT", () => {
    // Regular: 22 P + 4 double shifts; second guard: 13 days (6 P + 7 OT-only).
    const reg = DEC_WORK.slice(0, 22).map((d, i) => e("g1", d, "P", i < 4 ? 1 : 0));
    const other = DEC.slice(0, 13).map((d, i) => e("g2", d, i < 6 ? "P" : "", i < 6 ? 0 : 1));
    const r = run([...reg, ...other]);
    // 22 P (+4 double shifts stay OT); the second guard's 6 P fill 4 more days, 2 P + 7 OT are OT.
    expect(tot("g1", r.entries)).toEqual({ p: 22, ot: 4 });
    expect(tot("g2", r.entries)).toEqual({ p: 4, ot: 9 });
    expect(r.notCounted.filter((x) => x.candidateId === "g2")).toHaveLength(2);
    expect(r.asPresent).toHaveLength(0);
  });

  it("a reliever's OT days stay OT even when the regular was absent", () => {
    const reg = DEC_WORK.slice(0, 19).map((d) => e("g1", d, "P"));
    const rel = DEC_WORK.slice(19).map((d) => e("r1", d, "", 1, true));
    const r = run([...reg, ...rel]);
    expect(tot("g1", r.entries)).toEqual({ p: 19, ot: 0 });
    // The reliever's days were marked OT: they stay OT on the invoice too.
    expect(tot("r1", r.entries)).toEqual({ p: 0, ot: 6 });
  });

  it("several posts: each full-month guard gets his 26", () => {
    const r = run([...fullMonth("g1"), ...fullMonth("g2")], 2);
    expect(tot("g1", r.entries)).toEqual({ p: 26, ot: 0 });
    expect(tot("g2", r.entries)).toEqual({ p: 26, ot: 0 });
  });

  it("topUpRoles marks Days-minus choices only; Fixed 26 keeps the old rule", () => {
    const res = [{ designation_id: ROLE, quantity: 1, payroll_day_base_id: "m4" }, { designation_id: "other", quantity: 1, payroll_day_base_id: "f26" }];
    const bases = [{ id: "m4", fixed_days: 4, weekly_off_top_up: true, method: "actual_minus_days" }, { id: "f26", fixed_days: 26, weekly_off_top_up: true, method: "fixed" }];
    const m = topUpRoles(res, bases, "payroll_day_base_id", 30);
    expect(m.get(ROLE)).toEqual({ base: 26, posts: 1, fillPosts: true });
    expect(m.get("other")?.fillPosts).toBeUndefined();
    // The invoice (billing days) also counts OT inside the post's days as regular duty.
    const b = topUpRoles([{ designation_id: ROLE, quantity: 1, billing_day_base_id: "m4" }], bases, "billing_day_base_id", 30);
    expect(b.get(ROLE)).toEqual({ base: 26, posts: 1, fillPosts: true, sharedPosts: true });
  });

  // Owner 23-Dec (CLI4213 Kamrej): OT marked on the muster is paid as OT; only the invoice fills the post to 26.
  it("CLI4213: OT marked on the sheet is OT in payroll and on the invoice", () => {
    // Saved muster: 16 P, WO on 22-Nov, worked weekly offs (WO + OT) on 29-Nov, 6, 13, 20-Dec; reliever 9 OT on 3–12 Dec.
    const P16 = ["2026-11-21", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];
    const reg = [...P16.map((d) => e("g1", d, "P")), e("g1", "2026-11-22", "WO"), ...["2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20"].map((d) => e("g1", d, "WO", 1))];
    const rel = DEC.filter((d) => d >= "2026-12-03" && d <= "2026-12-12" && !sun(d)).map((d) => e("r1", d, "", 1, true));
    const entries = [...reg, ...rel];
    expect(tot("g1", entries)).toEqual({ p: 16, ot: 4 });
    expect(tot("r1", entries)).toEqual({ p: 0, ot: 9 });
    const pay = runPayroll(entries);
    expect(pay.asPresent).toHaveLength(0);
    expect(tot("g1", pay.entries)).toEqual({ p: 16, ot: 4 });
    expect(tot("r1", pay.entries)).toEqual({ p: 0, ot: 9 });
    // Invoice: marked OT stays OT (owner 23-Dec) — 16 P on main, 4 + 9 OT on the OT invoice.
    const inv = run(entries);
    expect(inv.asPresent).toHaveLength(0);
    expect(tot("g1", inv.entries)).toEqual({ p: 16, ot: 4 });
    expect(tot("r1", inv.entries)).toEqual({ p: 0, ot: 9 });
  });

  it("payroll: a second guard's own Present days stay Present (CLI4171: 29 P + 21 P on one post)", () => {
    const a = DEC.filter((d) => d !== "2026-11-22").map((d) => e("g1", d, "P"));
    const b = DEC_WORK.slice(0, 21).map((d) => e("g2", d, "P"));
    const pay = runPayroll([...a, ...b]);
    expect(tot("g1", pay.entries)).toEqual({ p: 26, ot: 3 });
    expect(tot("g2", pay.entries)).toEqual({ p: 21, ot: 0 });
    // The invoice fills the one post first: the second guard's days are billed as OT.
    const inv = run([...a, ...b]);
    expect(tot("g2", inv.entries)).toEqual({ p: 0, ot: 21 });
  });

  it("payroll: a guard above the post's days still has the extra Present paid as OT", () => {
    const r = runPayroll([...fullMonth("g1", "P")]);
    expect(tot("g1", r.entries)).toEqual({ p: 26, ot: 4 });
  });
});

describe("Main invoice = days × deployment, rest OT (contract switch, owner 23-Dec, L&T)", () => {
  const MINUS4 = { id: "m4", method: "actual_minus_days", fixed_days: 4, weekly_off_top_up: true };
  const bill = (entries: TopUpEntry[], mainFillsPosts: boolean, quantity = 1) =>
    applyWeeklyOffTopUp(entries, {
      periodDates: DEC,
      codes: CODES,
      resources: [{ designation_id: ROLE, quantity, billing_day_base_id: "m4" }],
      dayBases: [MINUS4],
      dayBaseColumn: "billing_day_base_id",
      mainFillsPosts,
    }).entries;
  const sum = (entries: TopUpEntry[], ids: string[]) =>
    ids.reduce((a, id) => { const t = totalsFor(id, DEC, entries); return { main: a.main + t.pDays, ot: a.ot + t.otDays }; }, { main: 0, ot: 0 });
  // Regular 17 P; a reliever covers 9 of his other working days (OT); a night guard does 19 OT on days he worked.
  const regular = work("reg", DEC_WORK.slice(0, 17));
  const reliever = work("rel", DEC_WORK.slice(17, 25), true).concat(work("rel", [DEC.find(sun)!], true));
  const night = work("night", DEC_WORK.slice(0, 17), true).map((e, i) => (i < 2 ? { ...e, ot_hours: 2 } : e));
  const all = [...regular, ...reliever, ...night];

  it("switch on: the post bills 26, everything else is OT (Cambridge 17 + 31 OT → 26 + 22 OT)", () => {
    const r = sum(bill(all, true), ["reg", "rel", "night"]);
    expect(r.main).toBe(26);
    expect(r.main + r.ot).toBe(17 + 9 + 19); // days the regular guard missed: real duties fill the 26, no Sunday on top (owner 28-Dec)
  });

  it("CLI4509: 25 P + 5 worked Sundays + 23 and 7 night duties → 26 on the main invoice, all 35 OT stay OT", () => {
    const day = [...work("day", DEC_WORK), ...DEC.filter(sun).map((d) => ({ ...work("day", [d])[0], code: "WO", ot_hours: 1 }))];
    const r = sum(bill([...day, ...work("n1", DEC.slice(0, 23), true), ...work("n2", DEC.slice(23, 30), true)], true), ["day", "n1", "n2"]);
    expect(r).toEqual({ main: 26, ot: 35 });
  });

  it("CLI4206: 20 P with a Sunday + 6 days of cover already make 26 → no extra Sunday, 3 OT (owner 28-Dec)", () => {
    const reg = work("reg", [...DEC_WORK.slice(0, 19), DEC.filter(sun)[4]]);
    const cover = work("cover", DEC_WORK.slice(19), true);
    const extra = work("extra", [DEC.filter(sun)[1], DEC_WORK[7], DEC_WORK[8]], true);
    expect(sum(bill([...reg, ...cover, ...extra], true), ["reg", "cover", "extra"])).toEqual({ main: 26, ot: 3 });
    // Without the worked Sunday the 28 real duties still make the month: 26 + 2 (L&T's revised MIS, 28-Dec).
    expect(sum(bill([...reg.slice(0, 19), ...cover, ...extra], true), ["reg", "cover", "extra"])).toEqual({ main: 26, ot: 2 });
  });

  it("CLI4408: the regular guard keeps his 5th Sunday when another regular guard worked his 3 missed days (owner 28-Dec)", () => {
    const missed = ["2026-12-03", "2026-12-04", "2026-12-05"];
    const milan = [...work("milan", DEC_WORK.filter((d) => !missed.includes(d))), { ...work("milan", ["2026-11-22"])[0], code: "WO", ot_hours: 1 }]
      .map((e) => (e.entry_date === "2026-11-24" ? { ...e, ot_hours: 1 } : e));
    const arun = work("arun", ["2026-11-22", ...missed]);
    // 22 + 1 Sunday + 3 = 26; the 2 OT and the other guard's Sunday duty stay OT.
    expect(sum(bill([...milan, ...arun], true), ["milan", "arun"])).toEqual({ main: 26, ot: 3 });
  });

  it("a guard who did all 25 working days keeps his Sunday, even when a second regular guard worked one (CLI4290)", () => {
    const e = [...work("a", DEC_WORK), ...work("b", [...DEC_WORK.slice(0, 8), DEC.filter(sun)[3]])];
    expect(sum(bill(e, true), ["a", "b"])).toEqual({ main: 26, ot: 9 });
  });

  it("a missed working day is made good by the post's own extra duties before the 5th Sunday is added (owner 28-Dec)", () => {
    // 24 working days + a worked weekly off + a second duty = 26 duties: the month is complete, nothing is added.
    const reg = [...work("reg", DEC_WORK.slice(0, 24)), ...work("reg", [DEC.filter(sun)[0]], true)];
    const second = work("night", [DEC_WORK[3]], true);
    expect(sum(bill([...reg, ...second], true), ["reg", "night"])).toEqual({ main: 26, ot: 0 });
    // One duty fewer: the Sunday completes it.
    expect(sum(bill(reg, true), ["reg"])).toEqual({ main: 26, ot: 0 });
  });

  it("three regular guards keeping every working day between them still earn the Sunday; the night stand-in stays OT (CLI4224)", () => {
    const e = [...work("a", DEC_WORK.slice(0, 7)), ...work("b", DEC_WORK.slice(7, 18)), ...work("c", DEC_WORK.slice(18)), ...work("n", DEC_WORK.slice(8, 13), true)];
    expect(sum(bill(e, true), ["a", "b", "c", "n"])).toEqual({ main: 26, ot: 5 });
  });

  it("switch off: only Present days fill the post (today's rule)", () => {
    const r = sum(bill(all, false), ["reg", "rel", "night"]);
    expect(r.main).toBe(17);
  });

  it("a reliever covering the one absent day: post fully covered → 26 with the 5th Sunday", () => {
    const e = [...work("reg", DEC_WORK.slice(0, 24)), ...work("rel", [DEC_WORK[24]], true)];
    const r = sum(bill(e, true), ["reg", "rel"]);
    expect(r).toEqual({ main: 26, ot: 0 });
  });

  it("one role at two duty lengths is capped per length (Koramangala: 8h × 5 = 130, 12h × 1 = 26)", () => {
    const at = (list: TopUpEntry[], h: number) => list.map((e) => ({ ...e, shift_hours: h }));
    // 8h: six guards × 25 = 150 duties for 5 posts; 12h: one guard works 18.
    const eight = ["a", "b", "c", "d", "e", "f"].flatMap((id) => at(work(id, DEC_WORK.slice(0, 25)), 8));
    const twelve = at(work("n", DEC_WORK.slice(0, 18)), 12);
    const out = applyWeeklyOffTopUp([...eight, ...twelve], {
      periodDates: DEC,
      codes: CODES,
      resources: [
        { designation_id: ROLE, quantity: 5, shift_hours: 8, billing_day_base_id: "m4" },
        { designation_id: ROLE, quantity: 1, shift_hours: 12, billing_day_base_id: "m4" },
      ],
      dayBases: [MINUS4],
      dayBaseColumn: "billing_day_base_id",
      mainFillsPosts: true,
    }).entries;
    const line = (h: number, ids: string[]) =>
      sum(out.filter((e) => Number(e.shift_hours) === h), ids);
    const e8 = line(8, ["a", "b", "c", "d", "e", "f"]);
    expect(e8.main).toBeLessThanOrEqual(130);
    expect(e8.main + e8.ot).toBeGreaterThanOrEqual(150);
    expect(line(12, ["n"]).main).toBe(18); // never borrows the 8h guards' days
  });

  it("days nobody worked are never billed: 20 duties stay 20", () => {
    const r = sum(bill(work("reg", DEC_WORK.slice(0, 20)), true), ["reg"]);
    expect(r).toEqual({ main: 20, ot: 0 });
  });

  it("two people deployed: 52 on the main invoice, rest OT", () => {
    const e = [...work("a", DEC), ...work("b", DEC), ...work("c", DEC_WORK.slice(0, 5), true)];
    const r = sum(bill(e, true, 2), ["a", "b", "c"]);
    expect(r.main).toBe(52);
    expect(r.main + r.ot).toBe(65);
  });
});
