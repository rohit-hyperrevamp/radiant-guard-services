import { describe, expect, it } from "vitest";

import { flagOffCellsAgainstPrintedTotal } from "./migration-sheet.server";

const row = (marks: string) =>
  marks.split(" ").map((code, i) => ({ entry_date: `2026-12-${String(i + 1).padStart(2, "0")}`, code }));

describe("roster-less sheet reader: printed P total", () => {
  it("blanks weekly-off cells when fewer present days were read than printed", () => {
    const days = row("P P WO P P P WO P");
    expect(flagOffCellsAgainstPrintedTotal(days, 7)).toEqual(["2026-12-03", "2026-12-07"]);
    expect(days.map((d) => d.code).join(" ")).toBe("P P  P P P  P");
  });
  it("leaves the row alone when the count matches or there is no total", () => {
    const days = row("P P WO P");
    expect(flagOffCellsAgainstPrintedTotal(days, 3)).toEqual([]);
    expect(flagOffCellsAgainstPrintedTotal(days, null)).toEqual([]);
    expect(days[2]!.code).toBe("WO");
  });
  it("counts half days as half", () => {
    const days = row("P HD WO P");
    expect(flagOffCellsAgainstPrintedTotal(days, 2.5)).toEqual([]);
    expect(flagOffCellsAgainstPrintedTotal(days, 3)).toEqual(["2026-12-03"]);
  });
});
