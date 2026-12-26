import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { runningPeriod } from "./payroll-period";

const w = (windowStartDay: number, windowEndDay: number) => ({ windowStartDay, windowEndDay });

describe("the period today falls in", () => {
  it("21 to 20: from the 21st it is the next month's period, across the year end", () => {
    expect(runningPeriod(w(21, 20), new Date(2026, 11, 26))).toEqual({ year: 2027, monthIdx: 0, start: "2026-12-21", end: "2027-01-20" });
    expect(runningPeriod(w(21, 20), new Date(2026, 11, 20))).toEqual({ year: 2026, monthIdx: 11, start: "2026-11-21", end: "2026-12-20" });
  });
  it("26 to 25 and the calendar month", () => {
    expect(runningPeriod(w(26, 25), new Date(2027, 1, 26))).toMatchObject({ start: "2027-02-26", end: "2027-03-25" });
    expect(runningPeriod(w(1, 31), new Date(2026, 11, 26))).toMatchObject({ monthIdx: 11, start: "2026-12-01", end: "2026-12-31" });
  });
});
