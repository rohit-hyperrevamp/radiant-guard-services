import { describe, expect, it } from "vitest";
import {
  earlyLeaveWarning,
  endPhase,
  endPromptDue,
  istTodayAt,
  officeOvertimeMs,
} from "./office-hours";

// 21-Dec-2026 in India: 09:00 IST = 03:30 UTC
const at = (hhmm: string) => Date.parse(`2026-12-21T${hhmm}:00+05:30`);

describe("office hours", () => {
  it("finds today's India time", () => {
    expect(istTodayAt(at("17:00"), "18:00")).toBe(at("18:00"));
    expect(istTodayAt(Date.parse("2026-12-21T19:00:00Z"), "18:00")).toBe(
      Date.parse("2026-12-22T18:00:00+05:30"),
    );
  });
  it("warns 10 minutes before the end and says over at the end", () => {
    expect(endPhase(at("17:45"), "18:00")).toBe("before");
    expect(endPhase(at("17:52"), "18:00")).toBe("soon");
    expect(endPhase(at("18:00"), "18:00")).toBe("over");
  });
  it("asks Continue / End at the end time, then every hour after Continue", () => {
    expect(endPromptDue(at("17:59"), "18:00", true)).toBe(false);
    expect(endPromptDue(at("18:00"), "18:00", true)).toBe(true);
    expect(endPromptDue(at("18:00"), "18:00", false)).toBe(false);
    expect(endPromptDue(at("18:30"), "18:00", true, at("18:01"))).toBe(false);
    expect(endPromptDue(at("19:02"), "18:00", true, at("18:01"))).toBe(true);
  });
  it("counts overtime only after the end time", () => {
    expect(
      officeOvertimeMs("2026-12-21T09:30:00+05:30", "2026-12-21T17:50:00+05:30", 0, "18:00"),
    ).toBe(0);
    expect(
      officeOvertimeMs("2026-12-21T09:30:00+05:30", "2026-12-21T19:15:00+05:30", 0, "18:00"),
    ).toBe(75 * 60_000);
    expect(officeOvertimeMs("2026-12-21T18:30:00+05:30", null, at("19:00"), "18:00")).toBe(
      30 * 60_000,
    );
  });
  it("warns before leaving early", () => {
    expect(earlyLeaveWarning(at("17:20"), "18:00", "6:00 PM")?.minutesLeft).toBe(40);
    expect(earlyLeaveWarning(at("18:05"), "18:00", "6:00 PM")).toBeNull();
  });
});
