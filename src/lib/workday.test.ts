import { describe, expect, it } from "vitest";
import {
  earlyLogoutWarning,
  firstNameOf,
  formatClock,
  formatDecimalHours,
  formatHoursMinutes,
  greetingFor,
  isStillWorkingDue,
  istDayLabel,
  istTimeLabel,
  logoutSummary,
  nextStillWorkingAt,
  overtimeMs,
  shouldGreet,
  workedMs,
} from "./workday";

const H = 3_600_000;
// 2026-12-12 09:03 IST = 03:33 UTC
const nineOhThree = Date.UTC(2026, 11, 12, 3, 33);

describe("greeting and labels (IST)", () => {
  it("says morning / afternoon / evening by IST hour", () => {
    expect(greetingFor(nineOhThree)).toBe("Good morning");
    expect(greetingFor(Date.UTC(2026, 11, 12, 6, 29))).toBe("Good morning"); // 11:59 IST
    expect(greetingFor(Date.UTC(2026, 11, 12, 6, 30))).toBe("Good afternoon"); // 12:00 IST
    expect(greetingFor(Date.UTC(2026, 11, 12, 11, 29))).toBe("Good afternoon"); // 16:59 IST
    expect(greetingFor(Date.UTC(2026, 11, 12, 11, 30))).toBe("Good evening"); // 17:00 IST
    expect(greetingFor(Date.UTC(2026, 11, 11, 19, 0))).toBe("Good morning"); // 00:30 IST
  });
  it("formats time and day in IST", () => {
    expect(istTimeLabel(nineOhThree)).toBe("9:03 AM");
    expect(istTimeLabel(Date.UTC(2026, 11, 12, 6, 30))).toBe("12:00 PM");
    expect(istTimeLabel(Date.UTC(2026, 11, 11, 18, 30))).toBe("12:00 AM");
    expect(istDayLabel(nineOhThree)).toBe("Saturday 12 Dec");
  });
  it("title-cases the first name", () => {
    expect(firstNameOf("RAHUL KUMAR")).toBe("Rahul");
    expect(firstNameOf("  priya ")).toBe("Priya");
    expect(firstNameOf(null)).toBe("");
  });
});

describe("timer and overtime maths", () => {
  const checkIn = new Date(nineOhThree).toISOString();
  it("ticks from the saved check-in while on duty and stops at check-out", () => {
    expect(workedMs(checkIn, null, nineOhThree + 5_000)).toBe(5_000);
    const out = new Date(nineOhThree + 8 * H + 12 * 60_000).toISOString();
    expect(workedMs(checkIn, out, nineOhThree + 20 * H)).toBe(8 * H + 12 * 60_000);
    expect(workedMs(null, null, nineOhThree)).toBe(0);
    expect(workedMs(checkIn, null, nineOhThree - 1_000)).toBe(0);
  });
  it("counts only time beyond the shift as overtime", () => {
    expect(overtimeMs(7 * H, 8)).toBe(0);
    expect(overtimeMs(9 * H + 5 * 60_000, 8)).toBe(H + 5 * 60_000);
    expect(overtimeMs(12 * H, 12)).toBe(0);
    expect(overtimeMs(13 * H, 12)).toBe(H);
    expect(overtimeMs(9 * H, 0)).toBe(H); // missing shift falls back to 8h
  });
  it("formats clocks and durations", () => {
    expect(formatClock(0)).toBe("00:00:00");
    expect(formatClock(8 * H + 12 * 60_000 + 5_000)).toBe("08:12:05");
    expect(formatClock(26 * H)).toBe("26:00:00");
    expect(formatHoursMinutes(8 * H + 12 * 60_000)).toBe("8h 12m");
    expect(formatHoursMinutes(H + 5 * 60_000)).toBe("1h 05m");
    expect(formatHoursMinutes(45 * 60_000)).toBe("45m");
    expect(formatDecimalHours(8.2)).toBe("8h 12m");
    expect(formatDecimalHours(null)).toBe("—");
  });
  it("writes the thank-you summary with overtime only when there is some", () => {
    expect(logoutSummary("Rahul", 8 * H + 12 * 60_000, 12 * 60_000)).toEqual({
      title: "Thank you for today, Rahul!",
      description: "You worked 8h 12m (including 12m overtime). Great job.",
    });
    expect(logoutSummary("", 7 * H, 0).description).toBe("You worked 7h 00m. Great job.");
  });
});

describe("Are you still working? schedule", () => {
  const punch = { check_in_at: new Date(nineOhThree).toISOString(), check_out_at: null };
  it("is first due when the shift length is reached", () => {
    expect(nextStillWorkingAt(punch, 8, {})).toBe(nineOhThree + 8 * H);
    expect(nextStillWorkingAt(punch, 12, {})).toBe(nineOhThree + 12 * H);
    expect(isStillWorkingDue(punch, 8, {}, nineOhThree + 8 * H - 1)).toBe(false);
    expect(isStillWorkingDue(punch, 8, {}, nineOhThree + 8 * H)).toBe(true);
  });
  it("asks again one hour after each Yes", () => {
    const yesAt = nineOhThree + 8 * H + 2 * 60_000;
    expect(nextStillWorkingAt(punch, 8, { continuedAt: yesAt })).toBe(yesAt + H);
    expect(isStillWorkingDue(punch, 8, { continuedAt: yesAt }, yesAt + 30 * 60_000)).toBe(false);
    expect(isStillWorkingDue(punch, 8, { continuedAt: yesAt }, yesAt + H)).toBe(true);
  });
  it("ignores an answer saved for an earlier login and never asks before the shift ends", () => {
    expect(nextStillWorkingAt(punch, 8, { continuedAt: nineOhThree - H })).toBe(nineOhThree + 8 * H);
    expect(nextStillWorkingAt(punch, 8, { continuedAt: nineOhThree + 60_000 })).toBe(nineOhThree + 8 * H);
  });
  it("stops after log out or without a login", () => {
    expect(nextStillWorkingAt({ ...punch, check_out_at: new Date(nineOhThree + 9 * H).toISOString() }, 8, {})).toBeNull();
    expect(nextStillWorkingAt(null, 8, {})).toBeNull();
    expect(isStillWorkingDue(null, 8, {}, nineOhThree + 20 * H)).toBe(false);
  });
});

describe("greeting eligibility", () => {
  it("greets only eligible people on a work day before they log in", () => {
    const base = { eligible: true, workday: true, punchState: "idle" as const, dismissed: false };
    expect(shouldGreet(base)).toBe(true);
    expect(shouldGreet({ ...base, eligible: false })).toBe(false);
    expect(shouldGreet({ ...base, workday: false })).toBe(false);
    expect(shouldGreet({ ...base, punchState: "in" })).toBe(false);
    expect(shouldGreet({ ...base, punchState: "done" })).toBe(false);
    expect(shouldGreet({ ...base, punchState: "loading" })).toBe(false);
    expect(shouldGreet({ ...base, dismissed: true })).toBe(false);
  });
});

describe("earlyLogoutWarning", () => {
  const H = 3_600_000;
  it("is silent once the shift is complete", () => {
    expect(earlyLogoutWarning(8 * H, 8)).toBeNull();
    expect(earlyLogoutWarning(13 * H, 12)).toBeNull();
  });
  it("says how long is left and that the day becomes HD from half the shift", () => {
    const w = earlyLogoutWarning(7 * H + 13 * 60_000, 8)!;
    expect(w.code).toBe("HD");
    expect(w.remainingMinutes).toBe(47);
    expect(w.description).toContain("47m");
    expect(earlyLogoutWarning(6 * H, 12)!.code).toBe("HD");
  });
  it("warns that less than half the shift is A", () => {
    expect(earlyLogoutWarning(3 * H, 8)!.code).toBe("A");
  });
});
