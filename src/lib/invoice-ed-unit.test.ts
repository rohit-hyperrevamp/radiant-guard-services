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

import { restateBillingLinesUnit } from "@/lib/invoice-duty-rates";
describe("Invoice rates shown as: every line per day or per hour", () => {
  const lines = [
    { kind: "P Days", rate: 816.25, quantity: 26, amount: 21222.5, unitLabel: "Duty" },
    { kind: "Extra Duty", rate: 816.25, quantity: 4, amount: 3265, unitLabel: "Duty" },
  ];
  it("per hour restates quantity and rate, amounts unchanged", () => {
    const out = restateBillingLinesUnit(lines, "hours", 8);
    expect(out.map((l) => [l.quantity, l.rate, l.amount, l.unitLabel])).toEqual([
      [208, 102.03, 21222.5, "hrs"],
      [32, 102.03, 3265, "hrs"],
    ]);
  });
  it("per day on an hourly line converts back; no choice leaves lines alone", () => {
    const hourly = [{ kind: "", rate: 102.03, quantity: 208, amount: 21222.5, unitLabel: "hrs" }];
    expect(restateBillingLinesUnit(hourly, "days", 8)[0]).toMatchObject({ quantity: 26, rate: 816.25, amount: 21222.5, unitLabel: "Duty" });
    expect(restateBillingLinesUnit(lines, null, 8)).toBe(lines);
  });
});
