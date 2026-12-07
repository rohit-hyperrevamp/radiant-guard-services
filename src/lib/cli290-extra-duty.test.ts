import { describe, expect, it } from "vitest";
import { invoiceExtraDutyRate, splitInvoiceDuties } from "./invoice-duty-rates";

describe("CLI290 Supervisor Extra Duty invoice", () => {
  // CLI290 Supervisor role's Invoice Extra Duty rate formula (contract_resources.invoice_ed_rate_formula).
  const context = { edRateFormula: "round(monthly_billing / 26 * 2, 2)", monthlyBilling: 26000 };
  it("uses monthly contract billing divided by 26 times two, not salary", () => {
    expect(invoiceExtraDutyRate([{ name: "Basic", amount: 13000 }], context)).toBe(2000);
    expect(invoiceExtraDutyRate([], { ...context, monthlyBilling: 29025.46 })).toBe(2232.73);
  });
  it("keeps regular quantities and Extra Duty quantities separate without double billing", () => {
    const rate = invoiceExtraDutyRate([], context);
    expect(rate).toBe(2000);
    const line = splitInvoiceDuties({ billedDays: 28, otDays: 2, regularRate: 1000, extraDutyRate: rate ?? 0 });
    expect(line.regularQuantity).toBe(26);
    expect(line.edQuantity).toBe(2);
    expect(line.regularAmount).toBe(26000);
    expect(line.edAmount).toBe(4000);
    expect(line.actual).toBe(30000);
  });
  it("preserves roles without the formula", () => {
    expect(invoiceExtraDutyRate([], { ...context, edRateFormula: null })).toBeNull();
    expect(invoiceExtraDutyRate([], { ...context, monthlyBilling: undefined })).toBeNull();
  });
});