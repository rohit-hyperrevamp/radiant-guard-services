import { describe, expect, it } from "vitest";
import { applyGuardMonthLimits, countFor, countGuardDuties, countedEntries, type DutyFeed, type DutyRow } from "./guard-duty-count";

const CODES = [
  { code: "P", counts_as_present: true, day_value: 1 }, { code: "HD", counts_as_present: true, day_value: 0.5 },
  { code: "WO", counts_as_present: false, day_value: 0 }, { code: "PH", counts_as_present: false, day_value: 1 }, { code: "A", counts_as_present: false, day_value: 0 },
];
const S = "2026-11-21", E = "2026-12-20";
const day = (i: number) => new Date(Date.UTC(2026, 10, 21 + i)).toISOString().slice(0, 10);
const row = (unitId: string, i: number, o: Partial<DutyRow> = {}): DutyRow => ({ candidateId: "g", unitId, date: day(i), designationId: "sg", shift: 12, code: "P", ot: 0, isReliever: false, origCode: null, origOt: null, chosenOt: false, ...o });
/** A day the main-site rule moved to OT: marked P, saved blank + 1. */
const moved = (unitId: string, i: number, o: Partial<DutyRow> = {}) => row(unitId, i, { code: "", ot: 1, isReliever: true, origCode: "P", origOt: 0, ...o });
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
const feed = (rows: DutyRow[], o: { on?: string[]; base?: number | null; sd?: "ot" | "regular"; limit?: string; period?: Record<string, [string, string]> } = {}): DutyFeed => {
  const units = [...new Set(rows.map((r) => r.unitId))];
  return {
    sites: units.map((u) => ({ unitId: u, code: u, name: u, start: o.period?.[u]?.[0] ?? S, end: o.period?.[u]?.[1] ?? E, on: o.on ? o.on.includes(u) : true, secondDuty: o.sd ?? "ot", limit: o.limit })),
    lines: units.map((u) => ({ unitId: u, designationId: "sg", designation: "Security Guard", base: o.base === undefined ? 26 : o.base, days: "x" })),
    rows,
  };
};
const one = (f: DutyFeed) => countGuardDuties(f, CODES).get("g")?.[0];
const at = (g: NonNullable<ReturnType<typeof one>>, u: string) => g.rows.filter((r) => r.unitId === u).reduce((a, r) => ({ r: a.r + r.regular, o: a.o + r.overtime }), { r: 0, o: 0 });

describe("guard duty count over all sites", () => {
  const owner = [...range(0, 16).map((i) => row("A", i)), ...range(16, 26).map((i) => moved("B", i)), ...range(25, 30).map((i) => moved("C", i))];
  it("16 + 10 + 5 = 26 regular + 5 OT", () => {
    const rows = [...range(0, 16).map((i) => row("A", i)), ...range(16, 26).map((i) => moved("B", i)), ...range(0, 5).map((i) => moved("C", i))];
    const g = one(feed(rows))!;
    expect([g.regular, g.overtime, g.mainUnitId]).toEqual([26, 5, "A"]);
    expect([at(g, "A"), at(g, "B"), at(g, "C")]).toEqual([{ r: 16, o: 0 }, { r: 10, o: 0 }, { r: 0, o: 5 }]);
  });
  it("a site whose payroll is processed keeps what it paid; duties added later elsewhere never lift him above 26", () => {
    const rows = [...range(0, 8).map((i) => row("B", i)), ...range(8, 30).map((i) => moved("A", i))];
    const f = { ...feed(rows), paid: [{ candidateId: "g", unitId: "B", ot: 0, monthly: true }] };
    const g = one(f)!;
    expect([at(g, "B"), at(g, "A"), g.mainUnitId]).toEqual([{ r: 8, o: 0 }, { r: 18, o: 4 }, "B"]);
    // The page of the site being worked out gives the same split; a paid page keeps showing what it paid, until a correction is open there.
    expect(at(countGuardDuties(f, CODES, { forUnit: "A" }).get("g")![0], "A")).toEqual({ r: 18, o: 4 });
    expect(at(countGuardDuties(f, CODES, { forUnit: "B" }).get("g")![0], "B")).toEqual({ r: 8, o: 0 });
    const amending = { ...f, paid: [{ ...f.paid[0], amending: true }] };
    expect(at(countGuardDuties(amending, CODES, { forUnit: "B" }).get("g")![0], "B")).toEqual({ r: 4, o: 4 });
    expect(at(countGuardDuties(amending, CODES, { forUnit: "A" }).get("g")![0], "A")).toEqual({ r: 18, o: 4 });
    // A payslip that paid OT keeps its OT, and the month's charges go to a payslip still to come.
    const h = one({ ...feed(rows), paid: [{ candidateId: "g", unitId: "B", ot: 5, monthly: false }] })!;
    expect([at(h, "B"), at(h, "A"), h.mainUnitId]).toEqual([{ r: 3, o: 5 }, { r: 22, o: 0 }, "A"]);
  });
  it("duties above the base go to OT at the last site, 27 when the contract says 27", () => {
    const rows = [...range(0, 16).map((i) => row("A", i)), ...range(16, 30).map((i) => moved("B", i))];
    expect(at(one(feed(rows))!, "B")).toEqual({ r: 10, o: 4 });
    expect(at(one(feed(rows, { base: 27 }))!, "B")).toEqual({ r: 11, o: 3 });
    expect(one(feed(rows, { base: null }))!.overtime).toBe(0);
  });
  it("the number chosen on the contract wins: 26, 27, by month, full month, any number — also at one site", () => {
    const rows = [...range(0, 16).map((i) => row("A", i)), ...range(16, 30).map((i) => moved("B", i))];
    const got = (limit: string, r = rows) => { const g = one(feed(r, { base: 25, limit }))!; return [g.regular, g.overtime]; };
    expect([got("26"), got("27"), got("month-4"), got("month"), got("20"), got("designation")]).toEqual([[26, 4], [27, 3], [26, 4], [30, 0], [20, 10], [25, 5]]);
    const single = range(0, 30).map((i) => row("A", i));
    expect([got("26", single), got("month", single)]).toEqual([[26, 4], [30, 0]]);
  });
  it("a site without the option keeps its regular duties, and they use up the guard's number first", () => {
    const rows = [...range(0, 20).map((i) => row("OFF", i)), ...range(20, 30).map((i) => moved("B", i))];
    expect(one(feed(rows, { on: ["B"], limit: "26" }))).toMatchObject({ regular: 6, overtime: 4, usedElsewhere: 20 });
  });
  it("a duty in the sheet's OT row stays OT; the same on a reliever line is his duty of the day", () => {
    expect(one(feed([row("A", 0), row("A", 1, { code: "", ot: 1 }), row("B", 2, { code: "", ot: 1, isReliever: true })]))).toMatchObject({ regular: 2, overtime: 1 });
  });
  it("the 5th Sunday paid as P stays, and is part of his 26", () => {
    // 21 Nov – 20 Dec 2026 has 5 Sundays (22, 29, 6, 13, 20): 25 working days worked at A, one Sunday at B.
    const sunday = (i: number) => new Date(`${day(i)}T00:00:00Z`).getUTCDay() === 0;
    const rows = [...range(0, 30).map((i) => (sunday(i) ? row("A", i, { code: "WO" }) : row("A", i))), moved("B", 1)];
    const f = feed(rows); f.lines.forEach((l) => (l.fifthSunday = true));
    const g = one(f)!;
    expect([g.regular, g.sundays.length, g.overtime]).toEqual([25, 1, 1]);
    expect(g.sundays).not.toContain(day(1));
  });
  it("no duty is lost or invented", () => {
    const g = one(feed(owner))!;
    expect(g.regular + g.overtime).toBe(31);
  });
  it("a second duty on the same day is OT, unless the contracts say it counts", () => {
    const rows = [row("A", 0), row("A", 1), moved("B", 1)];
    expect(one(feed(rows))).toMatchObject({ regular: 2, overtime: 1 });
    expect(one(feed(rows))!.rows[2].secondDuty).toBe(true);
    expect(one(feed(rows, { sd: "regular" }))).toMatchObject({ regular: 3, overtime: 0 });
  });
  it("each site follows its own choice for a second duty on the same day, never above the number", () => {
    const own = (f: ReturnType<typeof feed>, sd: Record<string, "ot" | "regular">) => ({ ...f, sites: f.sites.map((s) => ({ ...s, secondDuty: sd[s.unitId] ?? s.secondDuty })) });
    // Main site A says OT, B says regular: his duty at B on the same day is regular.
    const rows = [row("A", 0), row("A", 1), moved("B", 1)];
    expect(one(own(feed(rows), { B: "regular" }))).toMatchObject({ regular: 3, overtime: 0 });
    // The other way round the second duty is at A's choice of site only: B says OT, so it stays OT.
    expect(one(own(feed(rows), { A: "regular" }))).toMatchObject({ regular: 2, overtime: 1 });
    // 20 days at A with 10 same-day duties at B: 26 regular, 4 OT.
    const many = [...range(0, 20).map((i) => row("A", i)), ...range(0, 10).map((i) => moved("B", i))];
    expect(one(own(feed(many), { B: "regular" }))).toMatchObject({ regular: 26, overtime: 4 });
  });
  it("one site, option off at the other site, or another salary period: not touched", () => {
    expect(one(feed(range(0, 30).map((i) => row("A", i))))).toBeUndefined();
    expect(one(feed(owner, { on: ["A"] }))).toBeUndefined();
    expect(one(feed([row("A", 0), moved("B", 1)], { period: { B: ["2026-12-01", "2026-12-31"] } }))).toBeUndefined();
    expect(countGuardDuties(feed(owner, { on: [] }), CODES).size).toBe(0);
  });
  it("marked OT, worked weekly off, PH, offs and a hand-chosen reliever keep their meaning", () => {
    const rows = [row("A", 0, { ot: 1 }), row("A", 1, { code: "WO", ot: 1 }), row("A", 2, { code: "PH" }), row("A", 3, { code: "WO" }), row("A", 4), moved("B", 5, { chosenOt: true }), moved("B", 6)];
    const g = one(feed(rows))!;
    expect(g.rows.map((r) => [r.newCode, r.newOt])).toEqual([["P", 1], ["WO", 1], ["PH", 0], ["WO", 0], ["P", 0], ["", 1], ["P", 0]]);
  });
  it("half days and part-day OT stay exact", () => {
    const rows = [row("A", 0), row("A", 1), moved("B", 2, { origCode: "HD", ot: 0.5 }), moved("B", 3, { ot: 1.125, origOt: 0.125 })];
    expect(one(feed(rows))).toMatchObject({ regular: 3.5, overtime: 0.125 });
    expect(one(feed(rows, { base: 2.5 }))).toMatchObject({ regular: 2.5, overtime: 1.125 });
  });
  it("gives payroll this site's entries, and stops if attendance moved meanwhile", () => {
    const g = one(feed([row("A", 0), row("A", 1), moved("B", 2)]))!;
    const e = { candidate_id: "g", entry_date: day(2), designation_id: "sg", shift_hours: 12, code: "", ot_hours: 1 };
    expect(countedEntries([e], g, "B")[0]).toMatchObject({ code: "P", ot_hours: 0 });
    expect(() => countedEntries([{ ...e, code: "P" }], g, "B")).toThrow(/Calculate again/);
    expect(countFor(new Map([["g", [g]]]), "g", "B", S, E)).toBe(g);
    expect(countFor(new Map([["g", [g]]]), "g", "Z", S, E)).toBeNull();
  });
  it("PF never passes one month's limit over the sites; monthly charges fall once", () => {
    const pf = { name: "EE EPF", amount: 0, formulaMode: "advanced", formulaExpression: "min(basic, 15000) * 0.12" };
    const lwf = { name: "EE LWF", amount: 12, calcType: "fixed", fixedCalcMethod: "flat" as const };
    const wages = (basic: number) => ({ earnedGross: basic, components: [{ name: "Basic", amount: basic }], benefits: [], deductions: [{ ...pf, amount: Math.min(basic, 15000) * 0.12 }, { ...lwf }], employerContributions: [], totalDeductions: 0, netPay: 0 }) as never as Parameters<typeof applyGuardMonthLimits>[0];
    const res = { designationId: "sg", components: [{ name: "Basic", amount: 26000 }], benefits: [], deductions: [pf, lwf], employerContributions: [], payrollDayBase: null } as never as Parameters<typeof applyGuardMonthLimits>[1];
    const a = wages(16000), b = wages(10000);
    applyGuardMonthLimits(a, res, { share: 16 / 26, isMain: true });
    applyGuardMonthLimits(b, res, { share: 10 / 26, isMain: false });
    expect(a.deductions[0].amount + b.deductions[0].amount).toBeCloseTo(1800, 2);
    expect(a.deductions[1].amount + b.deductions[1].amount).toBe(12);
    expect(b.netPay).toBeCloseTo(10000 - b.deductions[0].amount, 2);
  });
  it("ESIC looks at the whole month's pay, not one site's part", () => {
    const esi = { name: "EE ESIC", amount: 75, capAmount: 21000 };
    const res = { designationId: "sg", components: [{ name: "Basic", amount: 26000 }], benefits: [], deductions: [esi], employerContributions: [], payrollDayBase: null } as never as Parameters<typeof applyGuardMonthLimits>[1];
    const mk = (basic: number) => ({ earnedGross: basic, components: [{ name: "Basic", amount: basic }], benefits: [], deductions: [{ ...esi }], employerContributions: [], totalDeductions: 75, netPay: 0 }) as never as Parameters<typeof applyGuardMonthLimits>[0];
    const high = mk(10000), low = mk(7000);
    applyGuardMonthLimits(high, res, { share: 10 / 26, isMain: false });
    applyGuardMonthLimits(low, res, { share: 10 / 26, isMain: false });
    expect([high.deductions[0].amount, low.deductions[0].amount]).toEqual([0, 75]);
  });
});
