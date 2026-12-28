import { describe, expect, it } from "vitest";
import { dutyDatesLabel, dutyDays, dutyRoleOf, dutyTimeLabel } from "./duty-assignments";

describe("duty assignment labels", () => {
  it("counts days inclusively", () => {
    expect(dutyDays("2026-12-16", "2026-12-16")).toBe(1);
    expect(dutyDays("2026-12-30", "2027-01-01")).toBe(3);
  });
  it("labels one day and ranges", () => {
    expect(dutyDatesLabel("2026-12-17", "2026-12-17")).toMatch(/17 Dec/);
    expect(dutyDatesLabel("2026-12-17", "2026-12-19")).toMatch(/3 days$/);
  });
  it("formats times", () => {
    expect(dutyTimeLabel("19:00:00")).toBe("7:00 PM");
    expect(dutyTimeLabel("07:30")).toBe("7:30 AM");
    expect(dutyTimeLabel("00:15")).toBe("12:15 AM");
  });
});

describe("role on the contract with two duty lengths", () => {
  const roles = [
    { designation_id: "sg", designation: "Security Guard", shift_hours: 8, people: 3 },
    { designation_id: "sg", designation: "Security Guard", shift_hours: 12, people: 1 },
    { designation_id: "hg", designation: "Head Guard", shift_hours: 8, people: 1 },
  ];
  it("keeps the length that was picked and never guesses one", () => {
    expect(dutyRoleOf(roles, "sg", 12)).toBe(roles[1]);
    expect(dutyRoleOf(roles, "sg", null)).toBeNull();
    expect(dutyRoleOf(roles, "hg", null)).toBe(roles[2]);
    expect(dutyRoleOf(roles, "hg", 12)).toBe(roles[2]);
    expect(dutyRoleOf(roles, null, null)).toBeNull();
  });
});
