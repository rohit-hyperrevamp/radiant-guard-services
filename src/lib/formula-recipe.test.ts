import { describe, expect, it } from "vitest";
import { evaluateExpression, validateExpression } from "./formula-engine";
import { COMMON_RECIPES, describeRecipe, explainRecipe, expressionToRecipe, recipeToExpression, sameAmounts } from "./formula-recipe";

describe("formula engine: only-when rules", () => {
  it("compares and branches", () => {
    expect(evaluateExpression("if(gross <= 21000, gross * 0.0075, 0)", { gross: 20000 })).toBeCloseTo(150);
    expect(evaluateExpression("if(gross <= 21000, gross * 0.0075, 0)", { gross: 21001 })).toBe(0);
    expect(evaluateExpression("if(gross > 21000, 200)", { gross: 25000 })).toBe(200);
    expect(evaluateExpression("(basic >= 100) * 5", { basic: 100 })).toBe(5);
  });
  it("refuses functions it does not know instead of counting them as 0", () => {
    expect(validateExpression("roundup(gross * 0.0075)").ok).toBe(false);
    expect(validateExpression("ceil(gross * 0.0075)").ok).toBe(true);
  });
});

describe("formula recipes", () => {
  const saved = [
    "min(basic + da, 15000) * 0.12",
    "(basic + da) * 0.13",
    "gross * 0.0325",
    "round((basic + da) * 0.40)",
    "min(gross - hra, 25000) * 0.13",
    "(basic + da) * 12 / 100",
    "ceil(min(15000, (basic + da) * 0.0075))",
    "12.5",
  ];
  it.each(saved)("opens %s as a sentence with the same amounts", (expr) => {
    const r = expressionToRecipe(expr);
    expect(r).not.toBeNull();
    expect(sameAmounts(expr, recipeToExpression(r!), ["basic", "da", "hra", "gross"])).toBe(true);
  });
  it("keeps special formulas in 'write my own'", () => {
    expect(expressionToRecipe("total_ctc / 6")).toBeNull();
    expect(expressionToRecipe("(basic + da) * 8 / 300")).toBeNull();
  });
  it("writes the formula people expect", () => {
    expect(recipeToExpression(COMMON_RECIPES[0].recipe)).toBe("min(basic + da, 15000) * 0.12");
    expect(describeRecipe(COMMON_RECIPES[0].recipe)).toBe("12% of (Basic + DA), counting at most ₹15,000");
    expect(recipeToExpression(COMMON_RECIPES[2].recipe)).toBe("if(gross <= 21000, ceil(gross * 0.0075), 0)");
  });
  it("explains the working and matches the engine", () => {
    const { steps, result } = explainRecipe(COMMON_RECIPES[0].recipe, { basic: 11362, da: 3900 });
    expect(result).toBe(1800);
    expect(steps.join(" | ")).toContain("Counted only up to ₹15,000");
    expect(explainRecipe(COMMON_RECIPES[2].recipe, { gross: 25356 }).result).toBe(0);
  });
});
