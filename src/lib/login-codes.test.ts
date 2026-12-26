import { describe, expect, it } from "vitest";
import { deviceLabel, firstCodeProblem, randomLoginCode, myLoginCodeProblem, myLoginCodeRefused, weakLoginCode } from "./login-codes";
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

describe("change my login code", () => {
  const info = { length: 4, lengths: [4, 6] };
  const ok = { current: "3210", next: "582947", again: "582947" };
  it("is ready only when every rule holds", () => {
    expect(myLoginCodeProblem(ok, info, "9000003210")).toBeNull();
    expect(myLoginCodeProblem({ ...ok, current: "32" }, info, null)).toMatch(/current 4-digit/);
    expect(myLoginCodeProblem({ ...ok, next: "58294", again: "58294" }, info, null)).toMatch(/4 or 6 digits/);
    expect(myLoginCodeProblem({ ...ok, next: "003210", again: "003210" }, info, "9000003210")).toMatch(/easy to guess/);
    expect(myLoginCodeProblem({ ...ok, again: "582940" }, info, null)).toMatch(/do not match/);
    expect(myLoginCodeProblem({ current: "5829", next: "5829", again: "5829" }, info, null)).toMatch(/same/);
  });
  it("says why it was refused", () => {
    expect(myLoginCodeRefused({ status: "ok" })).toBeNull();
    expect(myLoginCodeRefused({ status: "wrong", left: 1 })).toMatch(/1 try left/);
    expect(myLoginCodeRefused({ status: "locked" })).toMatch(/15 minutes/);
  });
});

describe("first private code", () => {
  it("wants 6 digits, not easy to guess, typed twice", () => {
    expect(firstCodeProblem("4821", "", [6], "9000012345")).toMatch(/6 digits/);
    expect(firstCodeProblem("012345", "012345", [6], "9000012345")).toMatch(/end of the mobile/);
    expect(firstCodeProblem("111111", "111111", [6], null)).toMatch(/same/);
    expect(firstCodeProblem("482913", "4829", [6], null)).toMatch(/again/);
    expect(firstCodeProblem("482913", "482914", [6], null)).toMatch(/do not match/);
    expect(firstCodeProblem("482913", "482913", [6], "9000012345")).toBeNull();
  });
  it("names the device in simple words", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 11) Chrome/120.0 Mobile Safari/537.36")).toBe("an Android phone (Chrome)");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36 Edg/120.0")).toBe("a Windows computer (Edge)");
  });
});
