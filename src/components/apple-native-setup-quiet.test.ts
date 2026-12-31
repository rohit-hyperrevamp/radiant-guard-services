import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("phone alerts registration at app start", () => {
  it("registers without showing a message", () => {
    const code = readFileSync("src/components/AppleNativeSetupCard.tsx", "utf8");
    const start = code.indexOf("if (!autoStart ||");
    const auto = code.slice(start, code.indexOf("}, [autoStart, phoneDigits]);", start));
    expect(auto).toContain("registerPushForCurrentUser()");
    expect(auto).not.toContain("toast");
  });
});
