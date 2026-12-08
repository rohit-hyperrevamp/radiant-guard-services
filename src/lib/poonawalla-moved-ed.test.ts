import { describe, expect, it } from "vitest";
import { splitInvoiceDuties, wholeExtraDutyDays } from "./invoice-duty-rates";
import { resolveOrgInvoiceSplit } from "./invoice-split";

describe("Contract switch (Poonawalla): whole Extra Duty days bill at the day rate", () => {
  it("counts every whole ED day; part-day hours stay hourly", () => {
    expect(wholeExtraDutyDays([{ ot_hours: 1 }, { ot_hours: "1.00" }, { ot_hours: 1.25 }, { ot_hours: 0.25 }, { ot_hours: null }])).toBe(3);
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
