import { describe, expect, it } from "vitest";
import { normalizeInvoiceEdUnit, resolveOrgInvoiceSplit } from "@/lib/invoice-split";
import { splitInvoiceDuties } from "@/lib/invoice-duty-rates";

describe("Extra Duty line per day / per hour (contract invoice_ed_unit)", () => {
  it("reads the contract choice onto the split, null stays default", () => {
    expect(
      resolveOrgInvoiceSplit({ invoice_ed_mode: "separate_lines", invoice_ed_unit: "hours" }, null)
        .edUnit,
    ).toBe("hours");
    expect(
      resolveOrgInvoiceSplit({ invoice_ed_mode: "separate_lines", invoice_ed_unit: "days" }, null)
        .edUnit,
    ).toBe("days");
    expect(
      resolveOrgInvoiceSplit({ invoice_ed_mode: "separate_lines" }, null).edUnit,
    ).toBeUndefined();
    expect(normalizeInvoiceEdUnit("weeks")).toBeNull();
  });

  it("CLI4348 pattern: 4 ED days on a 12h shift bill the same amount per day or per hour", () => {
    const dayRate = 28681.38 / 26; // contract day rate (exact)
    const base = {
      billedDays: 30,
      otDays: 4,
      regularRate: 1103.13,
      extraDutyRate: dayRate,
      shiftHours: 12,
      exactExtraDutyRate: true,
    };
    const perDay = splitInvoiceDuties({ ...base, extraDutyHourly: false });
    const perHour = splitInvoiceDuties({ ...base, extraDutyHourly: true });
    expect(perDay.edQuantity).toBe(4);
    expect(perHour.edQuantity).toBe(48);
    expect(perDay.edAmount).toBe(perHour.edAmount);
    expect(perDay.actual).toBe(perHour.actual);
  });
});
