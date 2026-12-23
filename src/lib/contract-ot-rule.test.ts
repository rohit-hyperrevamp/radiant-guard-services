import { describe, expect, it } from "vitest";
import { contractOtRuleOf } from "@/components/ContractOtBillingRate";
import { contractOtHourlyRate } from "@/lib/invoice-duty-rates";
import { resolveOrgInvoiceSplit } from "@/lib/invoice-split";

describe("OT billing rate comes only from the contract", () => {
  it("follows the billing rate, the billing days and the ÷ number", () => {
    expect(contractOtHourlyRate(26000, 26, 8)).toBeCloseTo(125, 8);
    expect(contractOtHourlyRate(31200, 26, 8)).toBeCloseTo(150, 8);
    expect(contractOtHourlyRate(26000, 26, 10)).toBeCloseTo(100, 8);
    expect(contractOtHourlyRate(26000, 26, null)).toBeNull();
  });
  it("has no rule until the contract carries one", () => {
    expect(contractOtRuleOf("2026-11-21", "")).toBeNull();
    expect(contractOtRuleOf(null, 8)).toBeNull();
    expect(contractOtRuleOf("2026-11-21", "12")).toEqual({ from: "2026-11-21", divisor: 12 });
    expect(resolveOrgInvoiceSplit({}, null, "2026-11-21").otHourDivisor).toBeUndefined();
    expect(resolveOrgInvoiceSplit({ invoice_ot_invoice_from: "2026-11-21", invoice_ot_hour_divisor: 12 }, null, "2026-11-21").otHourDivisor).toBe(12);
  });
});
