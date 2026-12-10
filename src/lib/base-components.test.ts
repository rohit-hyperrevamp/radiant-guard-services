import { describe, expect, it } from "vitest";
import { normalizeBaseComponents, normalizeFormulaLineBases } from "./base-components";
import { computeBenefitAmount, type BenefitItem } from "@/routes/admin.contracts.client-contracts";

// A plain name copied with object spread is split into letters — the shape
// that crashed the contract line editor (CLI1897) and zeroed payroll bases.
const splitBasic = { ...("Basic" as unknown as object) };

describe("contract formula base components", () => {
  it("reads plain names, editor objects and names split by object spread alike", () => {
    expect(splitBasic).toEqual({ 0: "B", 1: "a", 2: "s", 3: "i", 4: "c" });
    expect(
      normalizeBaseComponents(["Basic", { label: "DA", operator: "-" }, splitBasic, { 0: "C", 1: "c", 2: "a" }, null, ""]),
    ).toEqual([
      { label: "Basic", operator: "+" },
      { label: "DA", operator: "-" },
      { label: "Basic", operator: "+" },
      { label: "Cca", operator: "+" },
    ]);
  });

  it("gives saved lines usable bases so percentage deductions are not computed on 0", () => {
    const [line] = normalizeFormulaLineBases<BenefitItem>([
      { name: "EE EPF 12%", calcType: "percentage", percentage: 12, amount: 0, capAmount: 15000, baseComponents: [splitBasic] },
    ]);
    expect(line.baseComponents).toEqual([{ label: "Basic", operator: "+" }]);
    const components = [{ name: "Basic", amount: 10000 }] as never;
    expect(computeBenefitAmount({ ...line, baseComponents: [splitBasic] as never }, components)).toBe(1200);
  });
});
