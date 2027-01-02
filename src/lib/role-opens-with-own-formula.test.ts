import { describe, expect, it } from "vitest";
import { loadResourceLinesForEditor, settleStepComponents, type AllowanceType, type ContractResource } from "./contract-lines";
import { datedOtColumns } from "./contract-role-change";

const master = (formulaExpression: string | null) =>
  [
    { id: "b", name: "Basic", shortName: "Basic", displayName: "Basic", calcType: "fixed" },
    { id: "h", name: "HRA", shortName: "HRA", displayName: "HRA", calcType: "fixed", formulaMode: formulaExpression ? "advanced" : null, formulaExpression },
  ] as unknown as AllowanceType[];
const role = (hra: object) =>
  ({
    designationId: "d", serviceTypeId: "", quantity: 1, shiftHours: 8, payrollDayBaseId: null, billingDayBaseId: null, benefits: [], deductions: [], employerContributions: [],
    components: [{ allowanceId: "b", name: "Basic", amount: 10000, includeInOt: true }, { allowanceId: "h", name: "HRA", includeInOt: true, ...hra }],
  }) as unknown as ContractResource;
const withBasic = (r: ContractResource, m: AllowanceType[], basic: number) =>
  settleStepComponents(loadResourceLinesForEditor(r, m).components.map((c) => (c.name === "Basic" ? { ...c, amount: basic } : c)), m)[1]!;

describe("opening a saved role keeps each line's own formula", () => {
  const own = { amount: 1000, formulaMode: "advanced", formulaExpression: "basic * 0.10", contractOverride: true };
  it("neither erases it nor puts the master's formula in its place", () => {
    for (const m of [master(null), master("basic * 0.05")]) {
      const line = withBasic(role(own), m, 20000);
      expect(line.formulaExpression).toBe("basic * 0.10");
      expect(line.amount).toBeCloseTo(2000, 2);
    }
  });
  it("a line saved without a formula still follows its master", () => {
    expect(withBasic(role({ amount: 500 }), master("basic * 0.05"), 20000).amount).toBeCloseTo(1000, 2);
  });
});

it("a revised rate saves its own bill rounding only when it differs or already has one", () => {
  const a = role({ amount: 1 });
  expect(datedOtColumns(a, a, {})).not.toHaveProperty("round_off_final");
  expect(datedOtColumns({ ...a, roundOffFinal: true }, a, {})).toMatchObject({ round_off_final: true });
  expect(datedOtColumns(a, a, { round: true })).toMatchObject({ round_off_final: false });
});
