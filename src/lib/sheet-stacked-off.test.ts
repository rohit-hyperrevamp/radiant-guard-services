import { describe, expect, it } from "vitest";
import { stackedOffDates, type CheckCell } from "./sheet-read-checks";

const row = (marks: string) =>
  new Map<string, CheckCell>(
    marks.split(" ").map((m, i) => [`2026-01-${String(i + 1).padStart(2, "0")}`, { code: "P", ot: m === "3" ? 0.375 : m === "d" ? 1 : m === "2" ? 0.25 : 0 }]),
  );

describe("weekly off stacked in one cell", () => {
  it("is the weekly off when the extra present days equal those cells", () =>
    expect(stackedOffDates(row("p 3 p p p p p p 3 p"), 8)).toEqual(["2026-01-02", "2026-01-09"]));
  it("stays overtime when the printed total counts those days", () =>
    expect(stackedOffDates(row("p 3 p p p p p p 3 p"), 10)).toEqual([]));
  it("is not guessed when the numbers do not fit exactly", () => {
    expect(stackedOffDates(row("p 3 p p p p p p 3 p"), 9)).toEqual([]);
    expect(stackedOffDates(row("p 3 p 2 2 p p p 3 p"), 8)).toEqual([]);
    expect(stackedOffDates(row("p d p p p p p p d p"), 8)).toEqual([]);
  });
});
