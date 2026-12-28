import { describe, expect, it } from "vitest";
import { withOtTicks, type SalaryLines } from "./contract-lines";
import { isNewRelease } from "./release-watch";

describe("release watch", () => {
  it("moves only to a real, different release", () => {
    expect(isNewRelease("ad84ce89e001", "69a2998fc002")).toBe(true);
    expect(isNewRelease("ad84ce89e001", "ad84ce89e001")).toBe(false);
    expect(isNewRelease("ad84ce89e001", "<!DOCTYPE html>")).toBe(false);
    expect(isNewRelease("1798440000000", "69a2998fc002")).toBe(false);
  });
});

describe("extra duty tick", () => {
  const salary = { components: [{ name: "Basic", amount: 100, includeInOt: true }, { name: "Uniform Allowance", amount: 5, includeInOt: true }], benefits: [], deductions: [], employerContributions: [] } as unknown as SalaryLines;
  it("reaches the guards' salary line with the same pay item, and nothing else", () => {
    const off = withOtTicks(salary, ["Uniform Allowance"], false)!;
    expect(off.components.map((c) => c.includeInOt)).toEqual([true, false]);
    expect(withOtTicks(off, ["Uniform Allowance"], true)!.components.map((c) => c.includeInOt)).toEqual([true, true]);
    expect(withOtTicks(salary, ["Washing Allowance"], false)).toBe(salary);
    expect(withOtTicks(salary, ["Uniform Allowance"], false, () => true)).toBe(salary);
    expect(withOtTicks(null, ["Basic"], false)).toBeNull();
  });
});
