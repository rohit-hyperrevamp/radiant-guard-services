import { describe, expect, it } from "vitest";
import { splitInvoiceDuties, wholeExtraDutyDays } from "./invoice-duty-rates";
import { resolveOrgInvoiceSplit } from "./invoice-split";

describe("Contract switch (Poonawalla): moved-Present days bill at the day rate, marked OT stays OT", () => {
  it("Extra Duty marked on the sheet (OT row, worked weekly off, double shift, reliever OT) is not a day-rate duty", () => {
    expect(wholeExtraDutyDays([{ ot_hours: 1 }, { ot_hours: "1.00" }, { ot_hours: 1.25 }, { ot_hours: 0.25 }, { ot_hours: null }])).toBe(0);
  });
  it("a Present day the Payroll Days limit moved to Extra Duty bills at the day rate", () => {
    expect(wholeExtraDutyDays([{ ot_hours: 1, ed_from_cap: true, rule_applied: true, rule_orig_code: "P", rule_orig_ot: 0 }])).toBe(1);
    expect(wholeExtraDutyDays([{ ot_hours: 1, ed_from_cap: true }])).toBe(1);
  });
  it("a Present day the reliever rule moved to Extra Duty bills at the day rate", () => {
    expect(wholeExtraDutyDays([{ ot_hours: 1, rule_applied: true, rule_orig_code: "P", rule_orig_ot: 0 }])).toBe(1);
  });
  it("on a moved day the Extra Duty originally marked stays Extra Duty", () => {
    // P + 1 OT marked, then the P was moved: 2 ED duties = 1 moved Present (day rate) + 1 marked OT (OT rate).
    expect(wholeExtraDutyDays([{ ot_hours: 2, ed_from_cap: true, rule_applied: true, rule_orig_code: "P", rule_orig_ot: 1 }])).toBe(1);
    // P + 2 OT hours (0.25) moved: 1 moved Present; the 2 hours stay hourly.
    expect(wholeExtraDutyDays([{ ot_hours: 1.25, rule_applied: true, rule_orig_code: "P", rule_orig_ot: 0.25 }])).toBe(1);
  });
  it("the rule is the contract switch invoice_whole_ed_day_rate, never a client name", () => {
    expect(resolveOrgInvoiceSplit({ invoice_whole_ed_day_rate: true }, null).wholeEdAtDayRate).toBe(true);
    expect(resolveOrgInvoiceSplit({ invoice_whole_ed_day_rate: false }, null).wholeEdAtDayRate).toBeUndefined();
    expect(resolveOrgInvoiceSplit(null, null).wholeEdAtDayRate).toBeUndefined();
  });
  it("CLI3391: 26 P + 2 cap-moved days = 28 duties at the day rate, like the real invoice", () => {
    const moved = 2;
    const split = splitInvoiceDuties({ billedDays: 28, otDays: 2 - moved, regularRate: 836.66, extraDutyRate: 1112, shiftHours: 8, extraDutyHourly: true });
    expect(split.regularQuantity).toBe(28);
    expect(split.actual).toBe(23426.48);
  });
});

import { allocateInvoicePresent } from "./invoice-present-cap";
describe("whole-ED-day contracts: part-day hours never fill the Present allowance", () => {
  it("25 P + 0.5 ED (4 h) under a 26-day allowance keeps the 4 h as hours", () => {
    const [out] = allocateInvoicePresent([{ pool: "u|d|8", order: "a", present: 25, extraDuty: 0.5, wholeExtraDuty: 0, cap: 26 }]);
    expect(out).toEqual({ present: 25, extraDuty: 0.5, moved: 0 });
  });
  it("a whole reliever day still completes the allowance", () => {
    const [out] = allocateInvoicePresent([{ pool: "u|d|8", order: "a", present: 25, extraDuty: 1.5, wholeExtraDuty: 1, cap: 26 }]);
    expect(out).toEqual({ present: 26, extraDuty: 0.5, moved: -1 });
  });
  it("other contracts keep promoting any ED", () => {
    const [out] = allocateInvoicePresent([{ pool: "u|d|8", order: "a", present: 25, extraDuty: 0.5, cap: 26 }]);
    expect(out.present).toBe(25.5);
  });
});

import { withExtraDutyOrigins } from "./attendance-fetch";
describe("Extra Duty origins attach to the matching attendance row only", () => {
  it("matches unit, person, role, shift, line and date", () => {
    const entries = [
      { candidate_id: "c1", designation_id: "d1", entry_date: "2026-09-19", code: "", ot_hours: 1, shift_hours: 8, is_reliever: false },
      { candidate_id: "c1", designation_id: "d1", entry_date: "2026-09-20", code: "", ot_hours: 1, shift_hours: 8, is_reliever: false },
    ];
    const out = withExtraDutyOrigins(entries, [{ unit_id: "u1", candidate_id: "c1", designation_id: "d1", shift_hours: 8, is_reliever: false, entry_date: "2026-09-19", ed_from_cap: true, rule_applied: true, rule_orig_code: "P", rule_orig_ot: 0 }], "u1");
    expect(wholeExtraDutyDays(out as never)).toBe(1);
    expect(out[1]).toBe(entries[1]);
  });
});
