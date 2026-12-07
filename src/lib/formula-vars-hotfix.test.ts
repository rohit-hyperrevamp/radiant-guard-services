import { describe, expect, it } from "vitest";
import { isMissingStandardPayItemVar, isOptionalAllowanceVar, unknownFormulaVariables } from "./payroll-calc";

// CON16235 (IDE Technologies): roles without a Technical Allowance, reliever "Not applicable".
const comps = ["Basic", "DA", "HRA 5% (Basic+DA)", "WA", "Uniform Allowance", "Additional 4 Hours Allowance 50% (Basic+DA)"];

describe("saved formula variables (hotfix 25 Nov)", () => {
  it("does not treat billing add-on variables as unknown", () => {
    expect(unknownFormulaVariables("(total_ctc + reliever_charges) * 0.10", comps)).toEqual([]);
  });
  it("flags a missing optional allowance only as optional (counted as 0)", () => {
    const unknown = unknownFormulaVariables("min(gross - hra - technical_allowance, 15000) * 0.13", comps);
    expect(unknown).toEqual(["technical_allowance"]);
    expect(unknown.every(isOptionalAllowanceVar)).toBe(true);
  });
  it("still treats real typos as blocking", () => {
    const unknown = unknownFormulaVariables("basic + d_a", ["Basic", "DA"]);
    expect(unknown).toEqual(["d_a"]);
    expect(unknown.some((v) => !isOptionalAllowanceVar(v))).toBe(true);
  });
  it("counts a standard pay item the role does not have as 0 (CLI3852 Armed Guard PF)", () => {
    const names = ["Basic", "DA", "HRA", "Washing Allowance", "Skill Allowance", "Uniform Allowance", "Additional 4 Hours"];
    const unknown = unknownFormulaVariables("min(basic + da + washing_allowance + leave_pay + bonus + skill_allowance, 15000) * 0.12", names);
    expect(unknown).toEqual(["leave_pay", "bonus"]);
    expect(unknown.every((v) => isMissingStandardPayItemVar(v, names))).toBe(true);
  });
  it("still blocks when the role has a similarly named line (name mismatch, not a missing line)", () => {
    expect(isMissingStandardPayItemVar("leave_pay", ["Basic", "Leave Wages"])).toBe(false);
    expect(isMissingStandardPayItemVar("additional_4_hrs", ["Basic"])).toBe(false);
  });
});
