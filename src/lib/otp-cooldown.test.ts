import { describe, expect, it } from "vitest";
import { BLOCKED_WAIT_S, formatWait, nextCooldown, secondsLeft } from "./otp-cooldown";

describe("otp cooldown", () => {
  const t0 = 1_000_000;
  it("grows 30 → 60 → 120 s within 15 minutes", () => {
    const a = nextCooldown(null, t0);
    expect(secondsLeft(a, t0)).toBe(30);
    const b = nextCooldown(a, t0 + 31_000);
    expect(secondsLeft(b, t0 + 31_000)).toBe(60);
    const c = nextCooldown(b, t0 + 100_000);
    expect(secondsLeft(c, t0 + 100_000)).toBe(120);
    const d = nextCooldown(c, t0 + 300_000);
    expect(secondsLeft(d, t0 + 300_000)).toBe(120);
  });
  it("starts again at 30 s after 15 quiet minutes", () => {
    const a = nextCooldown(nextCooldown(null, t0), t0 + 60_000);
    const b = nextCooldown(a, t0 + 16 * 60_000);
    expect(b.count).toBe(1);
    expect(secondsLeft(b, t0 + 16 * 60_000)).toBe(30);
  });
  it("waits 5 minutes when MSG91 says blocked", () => {
    const a = nextCooldown(null, t0, true);
    expect(secondsLeft(a, t0)).toBe(BLOCKED_WAIT_S);
  });
  it("formats waits", () => {
    expect(formatWait(25)).toBe("25s");
    expect(formatWait(120)).toBe("2:00");
    expect(formatWait(95)).toBe("1:35");
  });
});
