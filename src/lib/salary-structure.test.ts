import { describe, expect, it } from "vitest";
import {
  contractEditorTotals,
  salaryEditorView,
  withSalaryValues,
  type BenefitItem,
  type ResourceComponent,
} from "@/routes/admin.contracts.client-contracts";
import { salaryRuleOf, toSalaryLine, toSalaryRow } from "./salary-structure";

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

function role(over: { components?: ResourceComponent[]; employer?: BenefitItem[]; deductions?: BenefitItem[] } = {}) {
  return {
    components: over.components ?? [comp("Basic", 12000), comp("DA", 3900), comp("Bonus", 7950, { formulaMode: "advanced", formulaExpression: "(basic + da) / 2", calcType: undefined })],
    benefits: [] as BenefitItem[],
    deductions: over.deductions ?? [line("EE PF 12%", 1908, { formulaMode: "advanced", formulaExpression: "(basic + da) * 12 / 100" })],
    employerContributions: over.employer ?? [line("ER PF 13%", 2067, { formulaMode: "advanced", formulaExpression: "(basic + da) * 13 / 100" }), line("Reliever Charges", 1000)],
    roundOffFinal: false,
    roundOffTotals: {},
  };
}

describe("salary rules", () => {
  it("reads absent / unknown rules as same as billing", () => {
    expect(salaryRuleOf({})).toEqual({ mode: "same" });
    expect(salaryRuleOf({ salary: { mode: "weird" } })).toEqual({ mode: "same" });
    expect(salaryRuleOf({ salary: { mode: "formula", formula: "  " } }).mode).toBe("same");
  });

  it("payroll copy: off drops the line, fixed and formula replace billing", () => {
    expect(toSalaryLine(line("Bonus", 500, { salary: { mode: "off" } }), true)).toBeNull();
    const fixed = toSalaryLine(line("Bonus", 500, { salary: { mode: "fixed", amount: 250 } }), true)!;
    expect(fixed.amount).toBe(250);
    expect(fixed.formulaExpression).toBeNull();
    const f = toSalaryLine(comp("Bonus", 7950, { salary: { mode: "formula", formula: "(basic + da) * 30 / 100", value: 4770, billed: 7950 } }), true)!;
    expect(f.amount).toBe(4770);
    expect(f.formulaExpression).toBe("(basic + da) * 30 / 100");
    expect("salary" in f).toBe(false);
  });

  it("a 'same' line pays its worked-out value only while billing is unchanged", () => {
    const fresh = toSalaryLine(comp("HRA", 800, { salary: { mode: "same", value: 600, billed: 800 } }), true)!;
    expect(fresh.amount).toBe(600);
    // Billing moved since (bulk revision): follow billing again.
    const stale = toSalaryLine(comp("HRA", 900, { salary: { mode: "same", value: 600, billed: 800 } }), true)!;
    expect(stale.amount).toBe(900);
  });

  it("rows without any rule are returned as the same object", () => {
    const row = { components: [comp("Basic", 1)], deductions: [], employer_contributions: [] };
    expect(toSalaryRow(row)).toBe(row);
    const withRule = { components: [comp("Basic", 1), comp("Bonus", 5, { salary: { mode: "off" } })], deductions: [] };
    expect((toSalaryRow(withRule).components as unknown[]).length).toBe(1);
  });
});

describe("salary column of the rate grid", () => {
  it("with no salary rule, salary equals billing to the paisa and nothing extra is saved", () => {
    const r = role();
    const billing = contractEditorTotals(r);
    const view = salaryEditorView(r, [], billing);
    expect(view.active).toBe(false);
    expect(view.gross).toBe(billing.gross);
    expect(view.ctc).toBe(billing.ctc);
    expect(view.net).toBe(billing.net);
    const saved = withSalaryValues(r, view);
    expect(JSON.stringify(saved.components)).toBe(JSON.stringify(r.components));
    expect(JSON.stringify(saved.employerContributions)).toBe(JSON.stringify(r.employerContributions));
  });

  it("own bonus formula changes salary only; billing totals stay", () => {
    const r = role();
    r.components[2] = { ...r.components[2], salary: { mode: "formula", formula: "(basic + da) * 30 / 100" } };
    const billing = contractEditorTotals(r);
    const view = salaryEditorView(r, [], billing);
    expect(view.active).toBe(true);
    expect(view.components[2]).toBeCloseTo(4770, 2);
    expect(view.gross).toBeCloseTo(12000 + 3900 + 4770, 2);
    expect(billing.gross).toBeCloseTo(12000 + 3900 + 7950, 2);
    // Saved: the bonus keeps its billing line and carries the salary value + billed amount.
    const saved = withSalaryValues(r, view);
    expect(saved.components[2].amount).toBe(7950);
    expect(saved.components[2].salary).toMatchObject({ mode: "formula", value: 4770, billed: 7950 });
    // Payroll copy pays 4770.
    const pay = toSalaryRow({ components: saved.components } as Record<string, unknown>);
    expect((pay.components as ResourceComponent[])[2].amount).toBe(4770);
  });

  it("a line not in salary leaves salary gross and the billing add-on stays billing only", () => {
    const r = role();
    r.components[2] = { ...r.components[2], salary: { mode: "off" } };
    const billing = contractEditorTotals(r);
    const view = salaryEditorView(r, [], billing);
    expect(view.components[2]).toBe(0);
    expect(view.gross).toBeCloseTo(15900, 2);
    expect(view.employer[1]).toBeNull(); // reliever
    expect(view.employer_total).toBeCloseTo(2067, 2);
  });
});
