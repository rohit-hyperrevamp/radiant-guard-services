import { describe, expect, it } from "vitest";
import { computeContractRateSegments } from "./payroll-rate-segments";

const dates = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
const resource = (relieverFormula: string) => ({
  name: "Fire Man",
  payrollDayBase: { method: "actual_days" },
  components: [{ name: "Basic", amount: 20000, calcType: "fixed" }],
  benefits: [],
  deductions: [],
  employerContributions: [
    { name: "Service Charge to the Agency", amount: 1500, calcType: "fixed" },
    { name: "Reliever Charges 1/6th", amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: relieverFormula },
  ],
});
const run = (formula: string) =>
  computeContractRateSegments({
    segments: [{ from: dates[0], to: dates[29], resource: resource(formula) as never }],
    periodDates: dates,
    options: { savedContractOnly: true } as never,
    totalsForWindow: () => ({ pDays: 30, otHours: 0, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: 30 }),
  });

describe("billing add-on formulas naming the role's other add-on line", () => {
  it("does not block payroll (the contract and invoice resolve the name)", () => {
    const r = run("(total_ctc + service_charge_to_the_agency) / 6");
    expect(r.issues.filter((i) => i.blocking)).toEqual([]);
    expect(r.wages?.earnedGross).toBe(20000);
  });
  it("still blocks a genuinely unknown name", () => {
    const r = run("(total_ctc + no_such_line) / 6");
    expect(r.issues.some((i) => i.blocking && /no_such_line/.test(i.detail))).toBe(true);
  });
});
