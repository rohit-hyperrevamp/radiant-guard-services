import { expect, it } from "vitest";
import { isOutOfCredit } from "./ai-provider.server";

it("tells an empty account apart from a busy reader", () => {
  expect(isOutOfCredit(Object.assign(new Error("Payment Required"), { statusCode: 402 }))).toBe(true);
  expect(isOutOfCredit(new Error("Payment Required"))).toBe(true);
  expect(isOutOfCredit(Object.assign(new Error("Too many requests"), { statusCode: 429 }))).toBe(false);
  expect(isOutOfCredit(new Error("The model is overloaded"))).toBe(false);
});
