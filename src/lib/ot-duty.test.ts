import { describe, expect, it } from "vitest";
import { otDutyStage } from "./ot-duty";
import { logoutCelebration } from "./shift-start";
import { GUARD_REMIND_MS, nextStillWorkingAt, STILL_WORKING_REPEAT_MS } from "./workday";

const at = (t: string) => Date.parse(`2026-12-28T${t}:00+05:30`);
const duty = { opens_at: "2026-12-28T19:30:00+05:30", ends_at: "2026-12-29T00:00:00+05:30", in_at: null, out_at: null, regular_open: false };

describe("OT duty from the officer", () => {
  it("opens 30 minutes before, only after the normal duty has ended", () => {
    expect(otDutyStage(duty, at("19:00"))).toBe("early");
    expect(otDutyStage({ ...duty, regular_open: true }, at("19:45"))).toBe("endRegular");
    expect(otDutyStage(duty, at("19:45"))).toBe("ready");
  });
  it("runs until it is ended, and is over when it was never started", () => {
    expect(otDutyStage({ ...duty, in_at: "2026-12-28T20:00:00+05:30" }, at("23:59") + 3_600_000)).toBe("running");
    expect(otDutyStage({ ...duty, in_at: "x", out_at: "y" }, at("21:00"))).toBe("done");
    expect(otDutyStage(duty, at("23:59") + 120_000)).toBe("over");
  });
});

describe("a guard's own late log out is not OT", () => {
  const H = 3_600_000;
  it("counts one duty and shows no overtime", () => {
    const c = logoutCelebration("Test", 12 * H, 8, "en", true);
    expect([c.code, c.duties, c.otDuties, c.overtimeMs]).toEqual(["P", 1, 0, 0]);
    expect(logoutCelebration("Test", 12 * H, 8).otDuties).toBe(0.5);
  });
  it("reminds again after a few minutes, not an hour", () => {
    const punch = { check_in_at: new Date(0).toISOString(), check_out_at: null };
    const s = { continuedAt: 8 * H };
    expect(nextStillWorkingAt(punch, 8, s, GUARD_REMIND_MS)).toBe(8 * H + GUARD_REMIND_MS);
    expect(nextStillWorkingAt(punch, 8, s)).toBe(8 * H + STILL_WORKING_REPEAT_MS);
  });
});
