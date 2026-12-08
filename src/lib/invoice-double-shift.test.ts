import { describe, expect, it } from "vitest";
import { doubleShiftDays, DOUBLE_SHIFT_LINE_KIND } from "./invoice-duty-rates";
import { doubleShift2xApplies, resolveOrgInvoiceSplit } from "./invoice-split";

describe("contract setting: Bill double shifts at 2x", () => {
  it("counts only whole extra shifts on Present days", () => {
    expect(doubleShiftDays([
      { code: "P", ot_hours: 1 },      // double shift
      { code: "P", ot_hours: 0.5 },    // part-day extra hours: not a double shift
      { code: "PH", ot_hours: 1 },     // worked holiday: not a double shift
      { code: "WO", ot_hours: 1 },     // worked weekly off: not a double shift
      { code: "A", ot_hours: 1 },      // reliever-style ED day: not a double shift
      { code: "p", ot_hours: 2 },      // two extra shifts on one Present day
    ])).toBe(3);
  });

  it("applies only to periods inside its window; blank until continues every month", () => {
    const sepOnly = resolveOrgInvoiceSplit({ invoice_double_shift_2x: true, invoice_double_shift_from: "2026-09-20", invoice_double_shift_until: "2026-09-20" }, null);
    expect(doubleShift2xApplies(sepOnly, "2026-09-20")).toBe(true);
    expect(doubleShift2xApplies(sepOnly, "2026-08-20")).toBe(false);
    expect(doubleShift2xApplies(sepOnly, "2026-10-20")).toBe(false);
    const ongoing = resolveOrgInvoiceSplit({ invoice_double_shift_2x: true, invoice_double_shift_from: "2026-09-20", invoice_double_shift_until: null }, null);
    expect(doubleShift2xApplies(ongoing, "2027-03-20")).toBe(true);
    const off = resolveOrgInvoiceSplit({ invoice_double_shift_2x: false, invoice_double_shift_from: "2026-09-20" }, null);
    expect(doubleShift2xApplies(off, "2026-09-20")).toBe(false);
    expect(DOUBLE_SHIFT_LINE_KIND).toContain("2x");
  });
});
