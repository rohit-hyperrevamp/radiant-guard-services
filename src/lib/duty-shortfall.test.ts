import { describe, expect, it } from "vitest";
import { dutyShortfall } from "./duty-shortfall";

const p = { start: "2026-09-26", end: "2026-10-25" }; // 30 days
describe("duty-shortfall", () => {
  it("closed period: 10% or more short is flagged", () => {
    const s = dutyShortfall(1350, 1123, p, "2026-11-10")!;
    expect(s.partial).toBe(false);
    expect(s.expected).toBe(1350);
    expect(s.gap).toBe(-227);
    expect(Math.round(s.pct! * 100)).toBe(-17);
    expect(s.short).toBe(true);
    expect(dutyShortfall(100, 91, p, "2026-11-10")!.short).toBe(false);
    expect(dutyShortfall(100, 90, p, "2026-11-10")!.short).toBe(true);
  });
  it("running period compares only the days passed", () => {
    const s = dutyShortfall(300, 48, p, "2026-09-30")!; // 5 of 30 days → 50 expected
    expect(s.partial).toBe(true);
    expect(s.expected).toBe(50);
    expect(s.short).toBe(false);
  });
  it("a running period with nothing saved is not marked yet, a closed one is short", () => {
    expect(dutyShortfall(300, 0, p, "2026-09-30")!.unmarked).toBe(true);
    expect(dutyShortfall(300, 0, p, "2026-11-10")!.unmarked).toBe(false);
    expect(dutyShortfall(300, 0, p, "2026-11-10")!.short).toBe(true);
  });
  it("no standard or no data = nothing to show", () => {
    expect(dutyShortfall(0, 10, p, "2026-11-10")).toBeNull();
    expect(dutyShortfall(undefined, 10, p, "2026-11-10")).toBeNull();
    expect(dutyShortfall(100, 10, p, "2026-09-01")).toBeNull();
  });
});
