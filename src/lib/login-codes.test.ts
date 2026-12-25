import { describe, expect, it } from "vitest";
import { randomLoginCode, weakLoginCode } from "./login-codes";
import { loginCodeMessage } from "./otp.server";

describe("login codes", () => {
  it("warns about codes that are easy to guess", () => {
    expect(weakLoginCode("3210", "9876543210")).toMatch(/mobile/);
    expect(weakLoginCode("7777", null)).toMatch(/same/);
    expect(weakLoginCode("123456", null)).toMatch(/order/);
    expect(weakLoginCode("4826", "9876543210")).toBeNull();
  });
  it("makes random codes of the chosen length that are not weak", () => {
    for (const n of [4, 6, 8]) {
      for (let i = 0; i < 200; i++) {
        const c = randomLoginCode(n, "9876543210");
        expect(c).toMatch(new RegExp(`^\\d{${n}}$`));
        expect(weakLoginCode(c, "9876543210")).toBeNull();
      }
    }
  });
  it("only the ok answer opens the door", () => {
    expect(loginCodeMessage({ status: "ok" })).toBeNull();
    for (const r of [
      null,
      {},
      { status: "off" },
      { status: "locked" },
      { status: "wrong", left: 2 },
      { status: "wrong", left: 0 },
      { status: "?" },
    ])
      expect(loginCodeMessage(r)).toBeTruthy();
    expect(loginCodeMessage({ status: "wrong", left: 1 })).toContain("1 try left");
  });
});
