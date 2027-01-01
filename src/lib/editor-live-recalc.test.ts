import { describe, expect, it } from "vitest";
import { linkIdenticalSalaryLines, settleSalaryLines, settleStepComponents, settleStepDeductions, settleStepEmployer, settleStepOverlay } from "@/lib/contract-lines";

// The role editor works like a spreadsheet: change Basic and every line whose formula names it
// (directly or through another formula line) shows its new amount — billing and salary alike.
type Line = { name: string; amount: number };
const earnings = (basic: number) => [
  { allowanceId: "custom-basic", name: "Basic", amount: basic, calcType: "fixed" },
  { allowanceId: "custom-da", name: "DA", amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: "basic * 0.1" },
  { allowanceId: "custom-hra", name: "HRA", amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: "(basic + da) * 0.05" },
  { allowanceId: "custom-wash", name: "Washing", amount: 300, calcType: "fixed", contractOverride: true },
] as never[];
const statutory = (name: string, f: string) => ({ costComponentId: name, name, amount: 0, calcType: "percentage", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null, formulaMode: "advanced", formulaExpression: f });
const ded = [statutory("PF", "min(basic + da, 15000) * 0.12")] as never[];
const er = [statutory("ER EPF", "min(basic + da, 15000) * 0.13")] as never[];
const amount = (lines: unknown[], name: string) => (lines as Line[]).find((l) => l.name === name)?.amount;

/** Billing: the editor re-runs the earnings step until nothing changes, then the other sections. */
function billing(basic: number) {
  let comps = earnings(basic) as unknown as Parameters<typeof settleStepComponents>[0];
  for (let i = 0; i < 10; i++) {
    const next = settleStepComponents(comps, []);
    if (next === comps) break;
    comps = next;
  }
  return { comps, ded: settleStepDeductions(ded, comps, [], []), er: settleStepEmployer(er, comps, [], []) };
}

describe("role editor recalculates like a spreadsheet", () => {
  it("billing: formula earnings without a master follow Basic, chains included", () => {
    const b = billing(12000);
    expect(amount(b.comps, "DA")).toBe(1200);
    expect(amount(b.comps, "HRA")).toBe(660);
    expect(amount(b.comps, "Washing")).toBe(300); // a typed amount stays as typed
    expect(amount(b.ded, "PF")).toBe(1584);
    expect(amount(b.er, "ER EPF")).toBe(1716);
    const up = billing(14000);
    expect(amount(up.comps, "DA")).toBe(1400);
    expect(amount(up.comps, "HRA")).toBe(770);
    expect(amount(up.er, "ER EPF")).toBe(1950); // capped at 15,000
  });

  it("an earning kept on the contract with its own formula follows it, like payroll does", () => {
    const line = { allowanceId: null, name: "National Holidays", amount: 150, calcType: "percentage", formulaMode: "advanced", formulaExpression: "(basic + da) * 0.01", contractOverride: true };
    const next = settleStepComponents([...earnings(14000), { ...line }] as never, []);
    expect(amount(settleStepComponents(next, []), "National Holidays")).toBe(154);
  });

  it("salary: the same lines follow Basic too", () => {
    const s = settleSalaryLines({ components: earnings(12000), benefits: [], deductions: ded, employerContributions: er } as never, []);
    expect(amount(s.lines.components, "HRA")).toBe(660);
    expect(amount(s.lines.deductions, "PF")).toBe(1584);
    expect(amount(s.lines.employerContributions, "ER EPF")).toBe(1716);
    expect(s.gross).toBe(12000 + 1200 + 660 + 300);
  });

  it("a saved salary line identical to billing follows it; a line changed in salary keeps its own value", () => {
    const bill = { components: earnings(12000), benefits: [], deductions: ded, employerContributions: er } as never;
    const salary = { components: [{ ...(earnings(12000) as unknown[])[0] as object, payout: "yearly" }, { ...(earnings(11000) as unknown[])[0] as object, name: "Basic 2" }], benefits: [], deductions: ded, employerContributions: [{ ...(er as unknown[])[0] as object, amount: 999 }] } as never;
    const links = linkIdenticalSalaryLines(salary, bill);
    expect(links.has("components|basic")).toBe(true); // same as billing (payout ignored)
    expect(links.has("deductions|pf")).toBe(true);
    expect(links.has("employerContributions|er epf")).toBe(false); // changed in salary
    expect(links.has("components|basic 2")).toBe(false); // salary-only line
  });
});

describe("a saved line without a base list", () => {
  it("does not stop the role editor", () => {
    const comps = [{ allowanceId: "a", name: "Basic", amount: 10000 }] as never;
    const line = { costComponentId: "__custom_reliever_charges__", name: "Custom Reliever Charges", state: "", calcType: "fixed", amount: 500 } as never;
    const out = settleStepEmployer([line], comps, [], []);
    expect(out[0].amount).toBe(500);
    expect(settleStepOverlay([], comps, [], []).employer([line])[0].amount).toBe(500);
  });
});
