import { describe, expect, it } from "vitest";
import { compareScore, orderLikeCard, type CompareSheetRow } from "@/components/AttendanceCompareDialog";

const row = (empCode: string): CompareSheetRow => ({
  key: empCode, empCode, name: empCode, designation: "SG", reliever: false, codes: {}, ed: {}, present: 0, edDays: 0, phDays: 0, total: 0,
});

describe("Compare score strip", () => {
  it("matches when ours equals the sheet total", () => {
    expect(compareScore(565, 565)).toEqual({ state: "match", diff: 0 });
  });
  it("shows how many duties ours is short or over", () => {
    expect(compareScore(565, 564)).toEqual({ state: "under", diff: -1 });
    expect(compareScore(26, 26.5)).toEqual({ state: "over", diff: 0.5 });
  });
  it("asks for the sheet total when none is known", () => {
    expect(compareScore(null, 10).state).toBe("unknown");
  });
});

describe("Rows follow the card's sequence", () => {
  it("orders by the saved employee IDs, unknown people last", () => {
    const { rows, ordered } = orderLikeCard([row("A1"), row("B2"), row("C3"), row("X9")], ["c3", "A1", "B2"]);
    expect(ordered).toBe(true);
    expect(rows.map((r) => r.empCode)).toEqual(["C3", "A1", "B2", "X9"]);
  });
  it("keeps the sheet order when no card order is saved", () => {
    expect(orderLikeCard([row("B"), row("A")], null).rows.map((r) => r.empCode)).toEqual(["B", "A"]);
  });
});
