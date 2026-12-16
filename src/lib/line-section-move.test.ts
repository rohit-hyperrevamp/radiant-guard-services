import { describe, expect, it } from "vitest";
import {
  moveLineToSection,
  salaryLinesFromBilling,
  settleSalaryLines,
  type BenefitItem,
  type ResourceComponent,
} from "@/routes/admin.contracts.client-contracts";
import { computeWages } from "./payroll-calc";
import { deferredEarned, payoutCycleOf, salaryLinesToJson, toSalaryRow } from "./salary-structure";

const comp = (name: string, amount: number, extra: Partial<ResourceComponent> = {}): ResourceComponent => ({ allowanceId: `a-${name}`, name, amount, calcType: "fixed", ...extra });
const line = (name: string, amount: number, extra: Partial<BenefitItem> = {}): BenefitItem =>
  ({ costComponentId: `cc-${name}`, name, calcType: "percentage", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null, amount, state: "", formulaMode: null, formulaExpression: null, formulaVersion: null, ...extra }) as BenefitItem;
const f = (e: string) => ({ formulaMode: "advanced", formulaExpression: e, calcType: undefined });

const billing = () => ({
  components: [comp("Basic", 12000), comp("DA", 3900), comp("Bonus", 0, f("(basic + da) * 8.33 / 100"))],
  benefits: [] as BenefitItem[],
  deductions: [line("EE EPF 12%", 0, { formulaMode: "advanced", formulaExpression: "min(basic + da, 15000) * 0.12" })],
  employerContributions: [line("ER EPF 13%", 0, { formulaMode: "advanced", formulaExpression: "min(basic + da, 15000) * 0.13" })],
});
const moveIn = (s: ReturnType<typeof billing>, from: "components" | "deductions" | "employerContributions", name: string, to: "components" | "deductions" | "employerContributions") => {
  const arr = s[from] as (ResourceComponent | BenefitItem)[];
  const l = arr.find((x) => x.name === name)!;
  const next = { ...s, [from]: arr.filter((x) => x !== l) } as ReturnType<typeof billing>;
  (next[to] as unknown[]).push(moveLineToSection(l, to, Number(l.amount) || 0));
  return next;
};
const payroll = (lines: ReturnType<typeof settleSalaryLines>["lines"], pDays = 26) =>
  computeWages(
    { candidateId: "x", pDays, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: pDays, absentDays: 26 - pDays } as never,
    { designationId: "d", components: lines.components, benefits: lines.benefits, deductions: lines.deductions, employerContributions: lines.employerContributions, otBasis: "components", otMultiplier: 1, payrollDayBase: { method: "fixed_days", fixedDays: 26 } } as never,
    30, { savedContractOnly: true },
  );

describe("move any line to another section", () => {
  it("bonus in billing gross → salary employer contribution: out of gross, paid as contribution, formula kept", () => {
    const s0 = salaryLinesFromBilling(billing(), () => true);
    const s = moveIn(s0, "components", "Bonus", "employerContributions");
    const st = settleSalaryLines(s, []);
    expect(st.gross).toBe(15900);
    const bonus = st.lines.employerContributions.find((l) => l.name === "Bonus")!;
    expect(bonus.formulaExpression).toBe("(basic + da) * 8.33 / 100");
    expect(Number(bonus.amount)).toBeCloseTo(1324.47, 2);
    // Billing untouched: bonus still in billing gross.
    expect(billing().components.some((c) => c.name === "Bonus")).toBe(true);
    // Payroll: gross = Basic + DA only, bonus is an employer contribution (prorated by days).
    const w = payroll(st.lines);
    expect(w.earnedGross).toBe(15900);
    expect(w.components.some((c) => c.name === "Bonus")).toBe(false);
    expect(w.employerContributions.find((c) => c.name === "Bonus")!.amount).toBeCloseTo(1324.47, 1);
    const half = payroll(st.lines, 13);
    expect(half.earnedGross).toBe(7950);
    expect(half.employerContributions.find((c) => c.name === "Bonus")!.amount).toBeCloseTo(662.24, 0);
  });

  it("salary formula / cap changed after the move works in payroll", () => {
    let s = moveIn(salaryLinesFromBilling(billing(), () => true), "components", "Bonus", "employerContributions");
    s = { ...s, employerContributions: s.employerContributions.map((l) => (l.name === "Bonus" ? { ...l, formulaExpression: "min(basic + da, 10000) * 0.20" } : l)) };
    s = { ...s, components: s.components.map((c) => (c.name === "DA" ? { ...c, ...f("basic * 0.5") } : c)) };
    const st = settleSalaryLines(s, []);
    expect(st.lines.components.find((c) => c.name === "DA")!.amount).toBe(6000);
    expect(st.lines.employerContributions.find((l) => l.name === "Bonus")!.amount).toBe(2000);
    expect(st.lines.deductions.find((l) => l.name === "EE EPF 12%")!.amount).toBe(1800); // 15,000 cap
    const w = payroll(st.lines);
    expect(w.earnedGross).toBe(18000);
    expect(w.employerContributions.find((c) => c.name === "Bonus")!.amount).toBe(2000);
    expect(w.deductions.find((c) => c.name === "EE EPF 12%")!.amount).toBe(1800);
  });

  it("deduction → employer, employer → earnings, earnings → deduction and back", () => {
    let s = salaryLinesFromBilling(billing(), () => true);
    s = moveIn(s, "deductions", "EE EPF 12%", "employerContributions");
    s = moveIn(s, "employerContributions", "ER EPF 13%", "components");
    let st = settleSalaryLines(s, []);
    expect(st.lines.deductions.length).toBe(0);
    expect(st.lines.employerContributions.find((l) => l.name === "EE EPF 12%")!.amount).toBe(1800);
    expect(st.lines.components.find((l) => l.name === "ER EPF 13%")!.amount).toBe(1950);
    expect(st.gross).toBeCloseTo(15900 + 1324.47 + 1950, 2);
    s = moveIn(st.lines as never, "components", "ER EPF 13%", "deductions");
    st = settleSalaryLines(s, []);
    expect(st.lines.deductions.find((l) => l.name === "ER EPF 13%")!.amount).toBe(1950);
    expect(st.gross).toBeCloseTo(15900 + 1324.47, 2);
  });

  it("bonus monthly / quarterly / yearly: monthly pays every month, periodic accrues and pays at the cycle end", () => {
    const s = salaryLinesFromBilling(billing(), () => true);
    for (const payout of ["monthly", "quarterly", "half_yearly", "yearly"] as const) {
      const lines = { ...s, components: s.components.map((c) => (c.name === "Bonus" ? { ...c, payout } : c)) };
      const st = settleSalaryLines(lines, []);
      const row = toSalaryRow({ components: [], deductions: [], employer_contributions: [], salary_structure: salaryLinesToJson(st.lines) }) as Record<string, unknown>;
      const paidNow = (row.components as ResourceComponent[]).some((c) => c.name === "Bonus");
      expect(paidNow).toBe(payout === "monthly");
      if (payout !== "monthly") {
        expect(st.gross).toBe(15900);
        expect(row.salary_deferred).toEqual([{ name: "Bonus", amount: expect.closeTo(1324.47, 2), payout }]);
        const earned = deferredEarned(row.salary_deferred as never, { earnedGross: 7950, contractGross: 15900, components: [] });
        expect(earned[0].amount).toBeCloseTo(662.24, 1); // half month worked → half accrues
      }
    }
    expect(payoutCycleOf("2026-12-20", "quarterly")).toMatchObject({ end: "2026-12-31" });
    expect(payoutCycleOf("2026-12-20", "yearly")).toMatchObject({ end: "2027-03-31" });
  });

  it("billing lines move too, keeping their formula", () => {
    const b = billing();
    const moved = moveLineToSection(b.components[2], "deductions", 1324.47) as BenefitItem;
    expect(moved.costComponentId).toBe("a-Bonus");
    expect(moved.formulaExpression).toBe("(basic + da) * 8.33 / 100");
    const back = moveLineToSection(moved, "components", 1324.47) as ResourceComponent;
    expect(back.allowanceId).toBe("a-Bonus");
    expect(back.formulaExpression).toBe("(basic + da) * 8.33 / 100");
    const fixed = moveLineToSection(comp("Washing", 500), "employerContributions", 500) as BenefitItem;
    expect([fixed.calcType, fixed.amount]).toEqual(["fixed", 500]);
  });
});
