import { describe, expect, it } from "vitest";
import { calculateEsiAmounts, computeWages, roundEsiUp } from "./payroll-calc";

// Owner 20-Dec: nothing is rounded unless the owner opts in (a line's "Round off"
// tick or the contract's round-off switch). Imported roundMode and the old
// "Round ESI up" switch no longer change any amount.
const totals = { pDays: 26, otDays: 0, otHours: 0, phDays: 0, otherPaidDays: 0, tDays: 26 } as never;
const base = { method: "fixed_days", fixedDays: 26, weeklyOffDay: null };
const line = (name: string, expr: string, extra: Record<string, unknown> = {}) => ({
  name, amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: expr, ...extra,
});
const resource = (extra: Record<string, unknown> = {}) => ({
  designationId: "d",
  components: [{ name: "Basic", amount: 10021, calcType: "fixed" }, { name: "DA", amount: 3250, calcType: "fixed" }],
  benefits: [],
  deductions: [line("ESIC", "(basic + da) * 0.0075", extra)],
  employerContributions: [line("ESIC", "(basic + da) * 0.0325", extra)],
  payrollDayBase: base,
}) as never;
const amt = (l: { name: string; amount: number }[], n: string) => l.find((x) => x.name === n)?.amount;

describe("no automatic rounding", () => {
  it("keeps ESI exact to the paisa even when the line carries an imported roundMode", () => {
    for (const roundMode of [undefined, "up", "nearest"]) {
      const w = computeWages(totals, resource(roundMode ? { roundMode } : {}), 30, { savedContractOnly: true, esiRoundUp: true } as never);
      expect(amt(w.deductions, "ESIC")).toBeCloseTo(99.53, 2);
      expect(amt(w.employerContributions, "ESIC")).toBeCloseTo(431.31, 2);
    }
  });
  it("still rounds a line the owner ticked Round off", () => {
    const w = computeWages(totals, resource({ roundOff: true }), 30, { savedContractOnly: true } as never);
    expect(amt(w.deductions, "ESIC")).toBe(100);
    expect(amt(w.employerContributions, "ESIC")).toBe(431);
  });
  it("the old Round ESI up pass changes nothing", () => {
    const w = computeWages(totals, resource(), 30, { savedContractOnly: true } as never);
    expect(roundEsiUp(w)).toBe(w);
  });
  it("statutory ESI helper gives paise, not the next rupee", () => {
    const r = calculateEsiAmounts(13271, [] as never);
    expect(r.employee).toBeCloseTo(99.53, 2);
    expect(r.employer).toBeCloseTo(431.31, 2);
  });
});
