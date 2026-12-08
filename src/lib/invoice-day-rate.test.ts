import { describe, expect, it } from "vitest";
import { invoiceDayFormulaRate } from "./invoice-duty-rates";

describe("contract role invoice day rate", () => {
  it("returns the agreed per-duty rate, blank = none", () => {
    expect(invoiceDayFormulaRate("545.24", [])).toBe(545.24);
    expect(invoiceDayFormulaRate("", [])).toBeNull();
    expect(invoiceDayFormulaRate(null, [])).toBeNull();
  });
  it("can be built from pay lines and the billing divisor", () => {
    expect(invoiceDayFormulaRate("round(monthly_billing / billing_days, 2)", [], { monthlyBilling: 14176.24, billingDays: 26 })).toBe(545.24);
    expect(invoiceDayFormulaRate("basic / 26", [{ name: "Basic", amount: 2600 }])).toBe(100);
  });
  it("prices 210 guard duties at the PO rate", () => {
    const rate = invoiceDayFormulaRate("545.24", [])!;
    expect(Math.round(rate * 210 * 100) / 100).toBe(114500.4);
  });
});
