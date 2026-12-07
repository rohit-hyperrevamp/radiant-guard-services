import { describe, expect, it } from "vitest";
import { billsWholeEdAtDayRate, splitInvoiceDuties, wholeExtraDutyDays } from "./invoice-duty-rates";

describe("Poonawalla: Present days moved to ED bill at the day rate", () => {
  it("counts only whole ED days that were Present days moved by the cap or the reliever rule", () => {
    expect(wholeExtraDutyDays([
      { ot_hours: 1, ed_from_cap: true },
      { ot_hours: "1.00", rule_orig_code: "P" },
      { ot_hours: 1, moved_from_p: true },
      { ot_hours: 1 }, // hand-entered full ED (worked weekly off / reliever line) stays at the ED rate
      { ot_hours: 0.25, ed_from_cap: true }, // part-day hours stay hourly
    ])).toBe(3);
  });
  it("only Poonawalla Fincorp uses the rule", () => {
    expect(billsWholeEdAtDayRate("Poonawalla Fincorp Ltd")).toBe(true);
    expect(billsWholeEdAtDayRate("Bank Of Baroda - Gujarat")).toBe(false);
  });
  it("CLI3391: 26 P + 2 cap-moved days = 28 duties at the day rate, like the real invoice", () => {
    const moved = 2;
    const split = splitInvoiceDuties({ billedDays: 28, otDays: 2 - moved, regularRate: 836.66, extraDutyRate: 1112, shiftHours: 8, extraDutyHourly: true });
    expect(split.regularQuantity).toBe(28);
    expect(split.actual).toBe(23426.48);
  });
});
