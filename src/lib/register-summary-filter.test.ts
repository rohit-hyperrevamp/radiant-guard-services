import { describe, expect, it } from "vitest";
import { matchesAttendanceStatus } from "./register-summary";
import type { PeriodStatus } from "./period-status";

const st = (attendance: PeriodStatus["attendance"]) =>
  ({ unitId: "u", attendance, handedOff: false, payroll: "none", invoice: "none", runId: null }) as unknown as PeriodStatus;

describe("attendance list status filters", () => {
  it("In progress shows only open sheets that have marks", () => {
    expect(matchesAttendanceStatus(st("draft"), "in_progress", true)).toBe(true);
    expect(matchesAttendanceStatus(st("draft"), "in_progress", false)).toBe(false);
    expect(matchesAttendanceStatus(st("submitted"), "in_progress", true)).toBe(false);
  });
  it("Open (not filled) shows only open sheets with no marks", () => {
    expect(matchesAttendanceStatus(st("draft"), "open", false)).toBe(true);
    expect(matchesAttendanceStatus(st("draft"), "open", true)).toBe(false);
    expect(matchesAttendanceStatus(st("approved"), "open", false)).toBe(false);
  });
  it("falls back to status-only when marks are not known yet", () => {
    expect(matchesAttendanceStatus(st("draft"), "in_progress")).toBe(true);
    expect(matchesAttendanceStatus(st("draft"), "open")).toBe(true);
  });
});
