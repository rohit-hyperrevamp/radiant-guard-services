import { describe, expect, it } from "vitest";
import { readStat, sameKind } from "./stat-value";

describe("tile values", () => {
  it("reads lakh, crore and thousand at their real size", () => {
    expect(readStat("₹3.81Cr")!.n).toBeCloseTo(38_100_000);
    expect(readStat("₹20.99L")!.n).toBeCloseTo(2_099_000);
    expect(readStat("₹10.6K")).toEqual({ n: 10_600, kind: "money" });
    expect(readStat("1,686")).toEqual({ n: 1686, kind: "count" });
    expect(readStat("-₹500")!.n).toBe(-500);
    expect(readStat("₹-500")!.n).toBe(-500);
    expect(readStat("38%")).toEqual({ n: 38, kind: "percent" });
    expect(readStat("12 months")).toEqual({ n: 12, kind: "count" });
    expect(readStat("5 left")).toEqual({ n: 5, kind: "count" });
    expect(readStat("—")).toBeNull();
    expect(readStat("…")).toBeNull();
    expect(readStat(null)).toBeNull();
  });
  it("never puts rupees and counts in one chart", () => {
    const tiles = [{ value: 6 }, { value: "₹10,600" }, { value: "0" }];
    expect(sameKind(tiles).map((t) => t.stat.n)).toEqual([6, 0]);
    expect(sameKind([])).toEqual([]);
  });
});
