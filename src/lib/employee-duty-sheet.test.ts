import { expect, it } from "vitest";
import { buildDutySheets } from "./employee-duty-sheet";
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
