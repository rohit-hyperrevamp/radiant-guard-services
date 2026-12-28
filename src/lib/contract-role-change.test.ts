import { describe, expect, it } from "vitest";
import { mapContractResourceRow } from "./contract-lines";
import { keepOldRate, needsStartChoice, onWrongRate, rolePatch, type RoleRateChange } from "./contract-role-change";

const role = (over: Record<string, unknown> = {}) => mapContractResourceRow({
  id: "r1", designation_id: "d1", quantity: 2, shift_hours: 8, components: [{ name: "Basic", amount: 10000 }, { name: "CCA", amount: 500 }], benefits: [], deductions: [],
  employer_contributions: [{ name: "ER EPF", amount: 1300 }], payroll_day_base_id: "p", billing_day_base_id: "b", ot_basis: "components", ot_multiplier: 1, salary_structure: {}, ...over,
});

describe("contract role change", () => {
  it("sees nothing when only the number of people changed", () => {
    expect(rolePatch(role(), role({ quantity: 5 }))).toBeNull();
  });
  it("carries only what changed, with the new gross", () => {
    const patch = rolePatch(role(), role({ components: [{ name: "Basic", amount: 10000 }] }))!;
    expect(Object.keys(patch).sort()).toEqual(["components", "gross"]);
    expect(patch.gross).toBe(10000);
  });
  it("from the next invoice keeps the old rate but the new people count", () => {
    const kept = keepOldRate(role(), role({ quantity: 5, components: [{ name: "Basic", amount: 12000 }] }));
    expect(kept.quantity).toBe(5);
    expect(rolePatch(role(), kept)).toBeNull();
  });
  it("asks only when bills exist, and sends the person to the dated rate when the role shows older amounts", () => {
    const c = (e: object) => ({ effect: { rate_from: null, same_as_rate: true, closed: false, ...e } }) as RoleRateChange;
    expect([needsStartChoice(c({})), needsStartChoice(c({ closed: true }))]).toEqual([false, true]);
    expect([onWrongRate(c({})), onWrongRate(c({ rate_from: "2026-11-21" })), onWrongRate(c({ rate_from: "2026-11-21", same_as_rate: false }))]).toEqual([false, false, true]);
  });
});
