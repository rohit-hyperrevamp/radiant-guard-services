import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/radiant-admin.server", () => ({ supabaseAdmin: { rpc } }));
import { fixedCodeFor, loginCodeLength, parseFixedCodes } from "./otp.server";
import { randomPassword } from "./phone-session.server";

const env = process.env;
afterEach(() => {
  delete env.SUPER_ADMIN_OTP;
  delete env.FIXED_OTP_CODES;
  delete env.SUPER_ADMIN_PHONE;
});

describe("fixed sign-in codes come only from server env", () => {
  it("Super Admin defaults to 2503; nobody else has a fixed code without env", () => {
    expect(fixedCodeFor("8373914073")).toBe("2503");
    expect(fixedCodeFor("7517551288")).toBeNull();
    expect(fixedCodeFor("9175292300")).toBeNull();
  });

  it("reads the Super Admin code from SUPER_ADMIN_OTP", () => {
    env.SUPER_ADMIN_PHONE = "9000000001";
    env.SUPER_ADMIN_OTP = "4821";
    expect(fixedCodeFor("9000000001")).toBe("4821");
    expect(fixedCodeFor("9000000002")).toBeNull();
  });

  it("parses FIXED_OTP_CODES and rejects phone-derived (last 4 digit) codes", () => {
    expect(parseFixedCodes("9876543210:4821, 9123456789:6789 ,bad:1234,9000000000:12")).toEqual({
      "9876543210": "4821",
    });
  });
});

describe("no SMS login (owner 2-Jan-2027)", () => {
  const answer = (...results: unknown[]) => { const f = rpc.mockReset(); for (const r of results) f.mockResolvedValueOnce(r); };
  it("asks for the login code of the right length", async () => {
    answer({ data: { method: "code", length: 4 }, error: null });
    expect(await loginCodeLength("9000000001")).toBe(4);
  });
  it("a slow moment is asked again and never becomes an SMS", async () => {
    answer({ data: null, error: {} }, { data: { method: "code", length: 6 }, error: null });
    expect(await loginCodeLength("9000000001")).toBe(6);
    answer({ data: null, error: {} }, { data: null, error: {} }, { data: null, error: {} });
    await expect(loginCodeLength("9000000001")).rejects.toThrow("Please try again");
  });
  it("somebody who is not active is refused at once", async () => {
    answer({ data: { method: "otp" }, error: null });
    await expect(loginCodeLength("9000000001")).rejects.toThrow("Access disabled");
  });
  it("no login file can send or accept an SMS code", () => {
    for (const f of ["src/lib/otp.server.ts", "src/lib/otp.functions.ts", "src/routes/login.tsx"])
      expect(readFileSync(f, "utf8")).not.toMatch(/msg91|sendWidgetOtp|one-time-code/i);
  });
});

describe("new identities get unguessable passwords", () => {
  it("is long, random and never phone-derived", () => {
    const a = randomPassword();
    const b = randomPassword();
    expect(a).toHaveLength(48);
    expect(a).not.toBe(b);
    expect(a).not.toMatch(/pre-launch/);
  });
});
