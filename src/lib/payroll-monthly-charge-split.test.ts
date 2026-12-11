import { describe, expect, it } from "vitest";
import { applySavedPayrollMonthlyCaps, type PayrollContractIssue } from "./payroll-contract-rules";

type Line = { name: string; amount: number; deductionCalcType?: "fixed_amount" };
const wages = (deductions: Line[], employerContributions: Line[] = []) => ({
  deductions, employerContributions, earnedGross: 20000, totalDeductions: 0, totalEmployerContributions: 0, netPay: 0, employerCost: 0,
}) as never;
const row = (id: string, tDays: number, saved: Line[], computed: Line[], side: "deductions" | "employerContributions" = "deductions") => ({
  id, totals: { tDays }, calculationIssues: [] as PayrollContractIssue[],
  resource: { designationId: "d", components: [], benefits: [], deductions: side === "deductions" ? saved : [], employerContributions: side === "employerContributions" ? saved : [] } as never,
  wages: side === "deductions" ? wages(computed) : wages([], computed),
});

describe("monthly charges when an employee splits the month across roles", () => {
  it("applies a full monthly charge once, on the line with most duty days", () => {
    const guard = row("e1", 17, [{ name: "Management Fee (Fixed)", amount: 600, deductionCalcType: "fixed_amount" }], [{ name: "Management Fee (Fixed)", amount: 600, deductionCalcType: "fixed_amount" }], "employerContributions");
    const armed = row("e1", 9, [{ name: "Management Fee (Fixed)", amount: 1000, deductionCalcType: "fixed_amount" }], [{ name: "Management Fee (Fixed)", amount: 1000, deductionCalcType: "fixed_amount" }], "employerContributions");
    applySavedPayrollMonthlyCaps([guard, armed]);
    expect([guard, armed].flatMap((r) => r.calculationIssues).some((i) => i.blocking)).toBe(false);
    expect((guard.wages as never as { employerContributions: Line[] }).employerContributions[0].amount).toBe(600);
    expect((armed.wages as never as { employerContributions: Line[] }).employerContributions[0].amount).toBe(0);
  });

  it("keeps charges already prorated by duty days on every line", () => {
    const a = row("e2", 25, [{ name: "ESIC", amount: 200, deductionCalcType: "fixed_amount" }], [{ name: "ESIC", amount: 193, deductionCalcType: "fixed_amount" }]);
    const b = row("e2", 1, [{ name: "ESIC", amount: 200, deductionCalcType: "fixed_amount" }], [{ name: "ESIC", amount: 8, deductionCalcType: "fixed_amount" }]);
    applySavedPayrollMonthlyCaps([a, b]);
    expect([a, b].flatMap((r) => r.calculationIssues).some((i) => i.blocking)).toBe(false);
    const total = [a, b].reduce((n, r) => n + (r.wages as never as { deductions: Line[] }).deductions[0].amount, 0);
    expect(total).toBe(201);
  });
});
