import { describe, expect, it } from "vitest";
import { dutyHoursOptions } from "@/lib/duty-hours";
import { isDutyHours, normShift } from "@/lib/shift-resources";
import { attendanceCodeForShift, overtimeDaysForShift } from "@/lib/shift-hours";

describe("custom duty lengths (Duty Types)", () => {
  it("keeps any whole duty length from 1 to 24 hours", () => {
    expect(normShift(9)).toBe(9);
    expect(normShift("10")).toBe(10);
    expect(normShift(12)).toBe(12);
    expect(normShift(0)).toBe(8);
    expect(normShift(9.5)).toBe(8);
    expect(normShift(25)).toBe(8);
    expect(normShift(null)).toBe(8);
    expect(isDutyHours(9)).toBe(true);
    expect(isDutyHours(0)).toBe(false);
  });

  it("offers Duty Types plus the standard lengths and the saved value", () => {
    expect(dutyHoursOptions([8, 12, 9])).toEqual([8, 9, 12]);
    expect(dutyHoursOptions([], 10)).toEqual([8, 10, 12]);
    expect(dutyHoursOptions([9.5, 0, 30])).toEqual([8, 12]);
  });

  it("measures attendance against a 9-hour duty", () => {
    expect(attendanceCodeForShift(9, 9)).toBe("P");
    expect(attendanceCodeForShift(5, 9)).toBe("HD");
    expect(attendanceCodeForShift(4, 9)).toBe("A");
    expect(overtimeDaysForShift(18, 9)).toBe(1);
  });
});
