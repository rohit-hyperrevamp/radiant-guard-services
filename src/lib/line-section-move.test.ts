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
        expect(row.salary_deferred).toEqual([{ name: "Bonus", amount: expect.closeTo(1324.47, 2), payout, formulaMode: "advanced", formulaExpression: "(basic + da) * 8.33 / 100" }]);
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

import { applyPeriodicPayouts, payoutMarkers, periodicPayoutsDue } from "./salary-structure";
import { groupPeriodicLines } from "@/components/PeriodicPayPanel";

describe("held contribution paid at cycle end", () => {
  const salary = (payout: "quarterly" | "yearly") => {
    const s = moveIn(salaryLinesFromBilling(billing(), () => true), "components", "Bonus", "employerContributions");
    return { ...s, employerContributions: s.employerContributions.map((l) => (l.name === "Bonus" ? { ...l, payout } : l)) };
  };
  it("a yearly bonus contribution is an employer cost every month and accrues for the employee", () => {
    const st = settleSalaryLines(salary("yearly"), []);
    expect(st.gross).toBe(15900);
    expect(st.lines.employerContributions.find((l) => l.name === "Bonus")!.amount).toBeCloseTo(1324.47, 2);
    const row = toSalaryRow({ components: [], deductions: [], employer_contributions: [], salary_structure: salaryLinesToJson(st.lines) }) as Record<string, unknown>;
    expect((row.employer_contributions as BenefitItem[]).some((l) => l.name === "Bonus")).toBe(true); // cost each month
    expect(row.salary_deferred).toEqual([{ name: "Bonus", amount: expect.closeTo(1324.47, 2), payout: "yearly", held: true }]);
  });
  it("months add up and the total is paid automatically in the cycle's last month (once)", () => {
    const acc = (run: string, end: string, amount: number, version = 1) => ({ payroll_run_id: run, candidate_id: "c1", version, period_end: end, deferred: [{ name: "Bonus", amount, payout: "quarterly" as const, held: true }] });
    const history = [acc("oct", "2026-10-20", 1000), acc("nov", "2026-11-20", 900), acc("nov", "2026-11-20", 1000, 2), acc("sep", "2026-09-20", 777)];
    // November: cycle (Oct–Dec) does not end → nothing paid.
    expect(periodicPayoutsDue("2026-11-01", "2026-11-30", "c1", [{ name: "Bonus", amount: 1000, payout: "quarterly", held: true }], history)).toEqual([]);
    // December: Oct + Nov (latest version) + Dec = 3,000 (September belongs to the previous quarter).
    const due = periodicPayoutsDue("2026-12-01", "2026-12-31", "c1", [{ name: "Bonus", amount: 1000, payout: "quarterly", held: true }], history);
    expect(due.map((d) => [d.name, d.amount, d.months, d.cycle.start])).toEqual([["Bonus", 3000, 3, "2026-10-01"]]);
    const wages = applyPeriodicPayouts({ components: [{ name: "Basic", amount: 12000 }], earnedGross: 15900, netPay: 14000, employerCost: 20000 }, due);
    expect(wages.netPay).toBe(17000);
    expect(wages.earnedGross).toBe(18900);
    expect(wages.employerCost).toBe(20000); // cost was recorded month by month
    expect(wages.components.at(-1)!.name).toMatch(/^Bonus — Oct 2026 – Dec 2026 payout$/);
    // Part already paid by hand is not paid twice.
    expect(periodicPayoutsDue("2026-12-01", "2026-12-31", "c1", [{ name: "Bonus", amount: 1000, payout: "quarterly" }], history, [{ candidate_id: "c1", line_name: "Bonus", cycle_start: "2026-10-01", amount: 3000 }])).toEqual([]);
    // The payslip marker closes the cycle in the periodic pay list.
    const list = groupPeriodicLines(
      [...history.map((h) => ({ ...h, employee_code: "E1", full_name: "A", payroll_runs: { period_end: h.period_end } })),
        { payroll_run_id: "dec", candidate_id: "c1", version: 1, employee_code: "E1", full_name: "A", payroll_runs: { period_end: "2026-12-31" }, deferred: [{ name: "Bonus", amount: 1000, payout: "quarterly" as const }, ...payoutMarkers(due)] as never }],
      [],
    );
    const q = list.find((l) => l.cycleStart === "2026-10-01")!;
    expect([q.amount, q.paid?.paid_note]).toEqual([3000, "Paid in payroll"]);
  });
  it("yearly: paid in the March payroll with the whole financial year", () => {
    const hist = ["2026-04-20", "2026-05-20", "2026-06-20", "2026-07-20", "2026-08-20", "2026-09-20", "2026-10-20", "2026-11-20", "2026-12-20", "2027-01-20", "2027-02-20"]
      .map((e, i) => ({ payroll_run_id: `r${i}`, candidate_id: "c1", version: 1, period_end: e, deferred: [{ name: "Bonus", amount: 1324.47, payout: "yearly" as const }] }));
    expect(periodicPayoutsDue("2027-02-01", "2027-02-28", "c1", [{ name: "Bonus", amount: 1324.47, payout: "yearly" }], hist)).toEqual([]);
    const due = periodicPayoutsDue("2027-03-01", "2027-03-31", "c1", [{ name: "Bonus", amount: 1324.47, payout: "yearly" }], hist);
    expect([due[0].months, due[0].amount, due[0].cycle.label]).toEqual([12, 15893.64, "Apr 2026 – Mar 2027"]);
  });
});
