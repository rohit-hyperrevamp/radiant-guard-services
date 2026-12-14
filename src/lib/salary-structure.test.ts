import { describe, expect, it } from "vitest";
import {
  contractEditorTotals,
  salaryLinesFromBilling,
  settleSalaryLines,
  type BenefitItem,
  type ResourceComponent,
} from "@/routes/admin.contracts.client-contracts";
import { groupPeriodicLines } from "@/components/PeriodicPayPanel";
import { withSalaryCopyOfBilling, deferredEarned, payoutCycleOf, salaryLinesToJson, salaryStructureOf, toSalaryRow } from "./salary-structure";

const comp = (name: string, amount: number, extra: Partial<ResourceComponent> = {}): ResourceComponent => ({
  allowanceId: `a-${name}`,
  name,
  amount,
  calcType: "fixed",
  ...extra,
});
const line = (name: string, amount: number, extra: Partial<BenefitItem> = {}): BenefitItem =>
  ({
    costComponentId: `cc-${name}`,
    name,
    calcType: "fixed",
    percentage: 0,
    baseComponents: [],
    capAmount: null,
    capFlatAmount: null,
    amount,
    state: "",
    formulaMode: null,
    formulaExpression: null,
    formulaVersion: null,
    ...extra,
  }) as BenefitItem;

const billing = () => ({
  components: [comp("Basic", 12000), comp("DA", 3900), comp("Bonus", 7950, { formulaMode: "advanced", formulaExpression: "(basic + da) / 2", calcType: undefined })],
  benefits: [] as BenefitItem[],
  deductions: [line("EE PF 12%", 1908, { formulaMode: "advanced", formulaExpression: "(basic + da) * 12 / 100" })],
  employerContributions: [line("ER PF 13%", 2067, { formulaMode: "advanced", formulaExpression: "(basic + da) * 13 / 100" }), line("Reliever Charges", 1000)],
});

describe("separate salary structure", () => {
  it("a role without a salary structure has NO salary lines — never the billing lines", () => {
    const row = { components: [comp("Basic", 1)], deductions: [], employer_contributions: [] };
    const paid = toSalaryRow(row) as Record<string, unknown>;
    expect(paid.components).toEqual([]);
    expect(paid.salary_missing).toBe(true);
    expect((toSalaryRow({ ...row, salary_structure: {} }) as Record<string, unknown>).components).toEqual([]);
    const copied = toSalaryRow(withSalaryCopyOfBilling(row)) as Record<string, unknown>;
    expect(copied.components).toEqual(row.components);
    expect(copied.salary_missing).toBe(false);
    expect(salaryStructureOf({ salary_structure: { components: [] } })).toBeNull();
  });

  it("payroll reads the salary lines; periodic earnings travel apart", () => {
    const row = {
      components: [comp("Basic", 12000)],
      deductions: [],
      employer_contributions: [],
      salary_structure: {
        components: [comp("Basic", 11000), comp("Bonus", 4770, { payout: "yearly" })],
        benefits: [],
        deductions: [line("EE PF 12%", 1320)],
        employer_contributions: [],
      },
    };
    const pay = toSalaryRow(row) as Record<string, unknown>;
    expect((pay.components as ResourceComponent[]).map((c) => c.name)).toEqual(["Basic"]);
    expect((pay.components as ResourceComponent[])[0].amount).toBe(11000);
    expect(pay.salary_deferred).toEqual([{ name: "Bonus", amount: 4770, payout: "yearly" }]);
    expect(row.components[0].amount).toBe(12000); // billing untouched
  });

  it("salary formulas are its own: bonus 30% in salary, half in billing", () => {
    const b = billing();
    const s = salaryLinesFromBilling(b, () => true);
    s.components = s.components.map((c) => (c.name === "Bonus" ? { ...c, formulaExpression: "(basic + da) * 30 / 100" } : c));
    const settled = settleSalaryLines(s, []);
    expect(settled.lines.components.find((c) => c.name === "Bonus")!.amount).toBe(4770);
    expect(settled.gross).toBe(12000 + 3900 + 4770);
    // Copies, not links: the billing bonus still bills (basic + da) / 2.
    expect(b.components[2].formulaExpression).toBe("(basic + da) / 2");
    // Reliever / management fee are copied like every billing line and kept by the salary,
    // shown apart from the salary cost (payroll records them, never pays them as wages).
    expect(s.employerContributions.some((l) => /reliever/i.test(l.name))).toBe(true);
    expect(settled.lines.employerContributions.some((l) => /reliever/i.test(l.name))).toBe(true);
    expect(settled.addOns).toBeGreaterThan(0);
    expect(settled.cost).toBe(settled.gross + settled.employer);
    const billTotals = contractEditorTotals({ ...b, roundOffTotals: {} }, { liveEsi: false });
    expect(billTotals.gross).toBe(12000 + 3900 + 7950);
  });

  it("periodic earnings are out of monthly gross and carry no deductions", () => {
    const s = salaryLinesFromBilling(billing(), (_sec, l) => l.name !== "ER PF 13%");
    s.components = s.components.map((c) => (c.name === "Bonus" ? { ...c, payout: "yearly" as const } : c));
    s.deductions = [line("EE PF 12%", 0, { formulaMode: "advanced", formulaExpression: "(basic + da + bonus) * 12 / 100" })];
    const settled = settleSalaryLines(s, []);
    expect(settled.gross).toBe(15900);
    expect(settled.periodic).toBe(7950);
    expect(settled.deductions).toBe(1908); // bonus is not on the monthly payslip
    expect(settled.cost).toBe(15900 + 7950);
    expect(salaryLinesToJson(settled.lines)!.components.find((c) => c.name === "Bonus")!.payout).toBe("yearly");
  });

  it("each month accrues the earned share; cycles follow the financial year", () => {
    expect(deferredEarned([{ name: "Bonus", amount: 1000, payout: "quarterly" }], { earnedGross: 7500, contractGross: 15000, components: [] })).toEqual([{ name: "Bonus", amount: 500, payout: "quarterly" }]);
    expect(deferredEarned([{ name: "Bonus", amount: 1000, payout: "yearly" }], { earnedGross: 16000, contractGross: 15000, components: [{ name: "Extra Duty", amount: 1000 }] })[0].amount).toBe(1000);
    expect(payoutCycleOf("2026-12-20", "quarterly")).toMatchObject({ start: "2026-10-01", end: "2026-12-31" });
    expect(payoutCycleOf("2027-02-28", "yearly")).toMatchObject({ start: "2026-04-01", end: "2027-03-31" });
    expect(payoutCycleOf("2026-09-30", "half_yearly")).toMatchObject({ start: "2026-04-01", end: "2026-09-30" });
    expect(payoutCycleOf("2027-01-31", "half_yearly")).toMatchObject({ start: "2026-10-01", end: "2027-03-31" });
  });

  it("the payout list sums the latest payslip of each month and marks paid cycles", () => {
    const snap = (run: string, version: number, end: string, amount: number) => ({
      payroll_run_id: run, candidate_id: "c1", version, employee_code: "E1", full_name: "A", deferred: [{ name: "Bonus", amount, payout: "quarterly" as const }], payroll_runs: { period_end: end },
    });
    const lines = groupPeriodicLines(
      [snap("r10", 1, "2026-10-20", 100), snap("r11", 1, "2026-11-20", 100), snap("r11", 2, "2026-11-20", 120), snap("r12", 1, "2026-12-20", 100), snap("r1", 1, "2027-01-20", 90)],
      [{ id: "p", candidate_id: "c1", line_name: "Bonus", payout: "quarterly", cycle_start: "2027-01-01", cycle_end: "2027-03-31", amount: 90, paid_on: "2027-01-25", paid_note: "UTR" }],
    );
    expect(lines.map((l) => [l.cycleStart, l.months, l.amount, !!l.paid])).toEqual([
      ["2026-10-01", 3, 320, false],
      ["2027-01-01", 1, 90, true],
    ]);
  });
});
