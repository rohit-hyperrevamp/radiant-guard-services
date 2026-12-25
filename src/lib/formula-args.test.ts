import { describe, expect, it } from "vitest";
import { validateExpression } from "./formula-engine";
import { blockedReason, type BankPerson } from "./bank-file";

describe("broken formulas are refused when they are written", () => {
  it.each(["min()", "max()", "floor(1, 2)", "if(1)", "basic * 1.2.3", "round(1, 2, 3)", "2 + min()"])("%s", (f) => {
    expect(validateExpression(f).ok).toBe(false);
  });
  it.each(["min(basic, 15000) * 0.12", "if(gross > 21000, 0, gross * 0.0075)", "round(basic, 2)", "max(1)", ".5 * basic", "if(a < b, 1)"])("%s", (f) => {
    expect(validateExpression(f)).toEqual({ ok: true });
  });
});

it("an account number of only zeros cannot be paid", () => {
  const p = { held: false, net_pay: 10, account_number: "000000000", ifsc: "ABCD0123456" } as BankPerson;
  expect(blockedReason(p)).toBe("Bank account number looks wrong");
  expect(blockedReason({ ...p, account_number: "001234567" })).toBeNull();
});
