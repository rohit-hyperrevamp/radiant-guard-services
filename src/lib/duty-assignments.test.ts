import { describe, expect, it } from "vitest";
import { dutyDatesLabel, dutyDays, dutyTimeLabel } from "./duty-assignments";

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
