import { describe, expect, it } from "vitest";
import { findSameFormula, sameFormulaAmounts } from "./formula-duplicate";

describe("formula duplicates", () => {
  const existing = [
    { id: "1", name: "EE EPF 12% (Basic + DA, cap ₹15,000)", formula_mode: "advanced", formula_expression: "min(basic + da, 15000) * 0.12", party: "employee" },
    { id: "2", name: "EE ESIC 0.75% (Gross − Washing)", formula_mode: "advanced", formula_expression: "(gross - washing_allowance) * 0.0075", party: "employee" },
  ];
  it("finds the same calculation written differently", () => {
    const hit = findSameFormula({ name: "EPF new", formula_mode: "advanced", formula_expression: "min((da + basic), 15000) * 12 / 100", party: "employee" }, existing);
    expect(hit?.id).toBe("1");
  });
  it("a different cap or pay item is not a duplicate", () => {
    expect(findSameFormula({ name: "x", formula_mode: "advanced", formula_expression: "min(basic + da, 25000) * 0.12", party: "employee" }, existing)).toBeNull();
    expect(findSameFormula({ name: "y", formula_mode: "advanced", formula_expression: "(gross - wa) * 0.0075", party: "employee" }, existing)).toBeNull();
  });
  it("employee and employer sides are kept apart", () => {
    expect(findSameFormula({ name: "z", formula_mode: "advanced", formula_expression: "min(basic + da, 15000) * 0.12", party: "employer" }, existing)).toBeNull();
  });
  it("ignores the item being edited", () => {
    expect(findSameFormula({ name: "EE EPF", formula_mode: "advanced", formula_expression: "min(basic + da, 15000) * 0.12", party: "employee" }, existing, "1")).toBeNull();
  });
  it("compares amounts, not text", () => {
    expect(sameFormulaAmounts("(basic + da) * 0.0481", "basic * 0.0481 + da * 0.0481")).toBe(true);
    expect(sameFormulaAmounts("(basic + da) * 0.0481", "(basic + da) * 0.04")).toBe(false);
  });
});
