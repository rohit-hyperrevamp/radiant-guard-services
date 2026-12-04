import { describe, expect, it } from "vitest";
import { computeAttendanceTotals } from "./payroll-calc";

// CLI3772 Sep-2026: 14 Sep was marked PH and is also a listed client holiday. The sheet showed 28.83 duties,
// the invoice 29.83, because the PH mark and the automatic holiday credit were both counted.
const codes = [
  { code: "P", counts_as_present: true, is_paid: true, day_value: 1 },
  { code: "PH", counts_as_present: false, is_paid: true, day_value: 1 },
  { code: "A", counts_as_present: false, is_paid: false, day_value: 0 },
] as never;
const entry = (entry_date: string, code: string) => ({ candidate_id: "c1", entry_date, code, ot_hours: 0 }) as never;
const dates = ["2026-09-13", "2026-09-14", "2026-09-15"];
const ph = { dates: ["2026-09-14"], multiplier: 1 };

describe("holiday counted once", () => {
  it("a PH-marked day on a listed holiday is one day, not two", () => {
    const t = computeAttendanceTotals("c1", dates, [entry("2026-09-13", "P"), entry("2026-09-14", "PH"), entry("2026-09-15", "P")], codes, ph);
    expect(t.phDays).toBe(1);
    expect(t.tDays).toBe(3);
  });
  it("a worked holiday still earns Present plus the holiday credit", () => {
    const t = computeAttendanceTotals("c1", dates, [entry("2026-09-14", "P")], codes, ph);
    expect(t.pDays).toBe(1);
    expect(t.phDays).toBe(1);
    expect(t.tDays).toBe(2);
  });
  it("an absent day on a listed holiday still earns the holiday credit once", () => {
    const t = computeAttendanceTotals("c1", dates, [entry("2026-09-14", "A")], codes, ph);
    expect(t.tDays).toBe(1);
  });
});
