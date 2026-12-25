import { describe, expect, it } from "vitest";
import { indiaToday } from "./asset-issues";
import { indiaDay, sameDayOfYear, yearsOn } from "./people-dates";

describe("birthdays and anniversaries use the India date", () => {
  it("just after midnight in India is already the new day", () => {
    const today = indiaToday(new Date("2026-03-04T19:00:00Z")); // 00:30 on 5 March in India
    expect(today).toBe("2026-03-05");
    expect(sameDayOfYear("1990-03-05", today)).toBe(true);
    expect(sameDayOfYear("1990-03-04", today)).toBe(false);
  });
  it("reads a saved time in India too", () => {
    expect(indiaDay("2024-03-04T20:00:00Z")).toBe("2024-03-05");
    expect(yearsOn("2024-03-04T20:00:00Z", "2026-03-05")).toBe(2);
  });
  it("ignores dates it cannot read", () => {
    expect(sameDayOfYear(null, "2026-03-05")).toBe(false);
    expect(sameDayOfYear("not a date", "2026-03-05")).toBe(false);
  });
});
