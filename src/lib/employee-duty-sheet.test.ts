import { describe, expect, it } from "vitest";
import { buildDutySheets, markAsPaid, markWithNewOt, otKeptWithNewCode } from "./employee-duty-sheet";
import type { DutyFeed, DutyRow } from "./guard-duty-count";
const codes = [{ code: "P", counts_as_present: true, day_value: 1 }, { code: "WO", counts_as_present: false, day_value: 0 }];
const day = (i: number) => new Date(Date.UTC(2026, 10, 21 + i)).toISOString().slice(0, 10);
const r = (u: string, i: number, moved: boolean): DutyRow => ({ candidateId: "g", unitId: u, date: day(i), designationId: "d", shift: 12, code: moved ? "" : "P", ot: moved ? 1 : 0, isReliever: moved, origCode: moved ? "P" : null, origOt: moved ? 0 : null, chosenOt: false });
const feed = (on: boolean): DutyFeed => ({
  sites: ["A", "B", "C"].map((u) => ({ unitId: u, code: u, name: u, start: day(0), end: day(29), on, secondDuty: "ot" as const })),
  lines: ["A", "B", "C"].map((u) => ({ unitId: u, designationId: "d", designation: "Security Guard", base: 26, days: "Fixed 26 Days" })),
  rows: [...Array.from({ length: 16 }, (_, i) => r("A", i, false)), ...Array.from({ length: 10 }, (_, i) => r("B", 16 + i, true)), ...Array.from({ length: 5 }, (_, i) => r("C", i + 25, true))],
});
it("shows the salary's own count, and the new count as a preview while the option is off", () => {
  const [off] = buildDutySheets(feed(false), "g", codes);
  expect([off.duties, off.regular, off.overtime, off.together]).toEqual([31, 16, 15, false]);
  expect(off.preview).toEqual({ regular: 26, overtime: 5, base: 26 });
  const [on] = buildDutySheets(feed(true), "g", codes);
  expect([on.duties, on.regular, on.overtime, on.together, on.preview]).toEqual([31, 26, 5, true, null]);
  expect(on.sites.map((s) => [s.code, s.regular, s.overtime])).toEqual([["A", 16, 0], ["B", 10, 0], ["C", 0, 5]]);
  expect(on.doubleDays).toEqual([{ date: day(25), sites: ["B", "C"] }]);
  expect(on.sites[1].cells.get(day(16))).toEqual({ code: "P", ot: 0, double: false });
});

const mark = (i: number, over: Partial<{ code: string; ot_hours: number; is_reliever: boolean }> = {}) =>
  ({ candidate_id: "g", entry_date: day(i), designation_id: "d", shift_hours: 12, is_reliever: true, code: "", ot_hours: 1, ...over });
it("shows a second client's duty as P until his number is full, then as OT, like the salary", () => {
  const [on] = buildDutySheets(feed(true), "g", codes);
  expect(markAsPaid(mark(16), on, "B")).toMatchObject({ code: "P", ot_hours: 0 });
  expect(markAsPaid(mark(26), on, "C")).toMatchObject({ code: "", ot_hours: 1 });
  const shown = Array.from({ length: 10 }, (_, i) => markAsPaid(mark(16 + i), on, "B"));
  expect(shown.filter((e) => e.code === "P").length).toBe(on.sites[1].regular);
});
it("leaves a mark alone when the option is off or the mark is newer than the count", () => {
  const [off] = buildDutySheets(feed(false), "g", codes), [on] = buildDutySheets(feed(true), "g", codes);
  expect(markAsPaid(mark(16), off, "B")).toEqual(mark(16));
  expect(markAsPaid(mark(16), undefined, "B")).toEqual(mark(16));
  expect(markAsPaid(mark(16, { ot_hours: 2 }), on, "B")).toMatchObject({ code: "", ot_hours: 2 });
});

describe("writing over a day the sheet shows as counted", () => {
  const savedOt = { code: "", ot_hours: 1 }, shownP = { code: "P", ot_hours: 0 };
  const savedP = { code: "P", ot_hours: 0 }, shownOt = { code: "", ot_hours: 1 };
  it("a duty stored as OT but shown as P does not stay behind A, Clear or P", () => {
    expect(otKeptWithNewCode(savedOt, shownP)).toBe(0);
  });
  it("a saved P shown as OT leaves nothing behind; real OT marked on the sheet stays", () => {
    expect(otKeptWithNewCode(savedP, shownOt)).toBe(0);
    expect(otKeptWithNewCode({ code: "P", ot_hours: 1 }, { code: "P", ot_hours: 1 })).toBe(1);
    expect(otKeptWithNewCode(savedOt, savedOt)).toBe(1);
    expect(otKeptWithNewCode(undefined, undefined)).toBe(0);
  });
  it("changing OT keeps the saved P", () => {
    expect(markWithNewOt(savedP, shownOt, 1)).toEqual({ code: "P", ot_hours: 0 });
    expect(markWithNewOt(savedP, shownOt, 2)).toEqual({ code: "P", ot_hours: 1 });
    expect(markWithNewOt(savedP, savedP, 1)).toEqual({ code: "P", ot_hours: 1 });
    expect(markWithNewOt(savedOt, shownP, 1)).toEqual({ code: "P", ot_hours: 1 });
    expect(markWithNewOt(undefined, undefined, 0.5)).toEqual({ code: "", ot_hours: 0.5 });
  });
});
