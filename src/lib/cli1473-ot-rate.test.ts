import { describe, expect, it } from "vitest";
import { invoiceExtraDutyRate } from "./invoice-duty-rates";

// CLI1473 Fulham rate card (Dec-2026): OT rate = (OT wage + ESIC 3.25%) / 26.
const guard = [
  { name: "Basic", amount: 10350, includeInOt: true },
  { name: "DA", amount: 3100, includeInOt: true },
  { name: "HRA", amount: 672.5, includeInOt: false },
  { name: "Bonus", amount: 1120.39, includeInOt: false },
];
const lady = [...guard, { name: "Additional Working Hrs", amount: 4100, includeInOt: true }];

describe("CLI1473 OT billing rate", () => {
  it("Security Guard OT = 534.12 per duty", () => {
    expect(invoiceExtraDutyRate("u", guard, { unitCode: "CLI1473", designationName: "Security Guard" })).toBe(534.12);
  });
  it("Lady Bouncer OT = 696.94 per duty", () => {
    expect(invoiceExtraDutyRate("u", lady, { unitCode: "CLI1473", designationName: "Lady Bouncer" })).toBe(696.94);
  });
  it("other sites are unaffected", () => {
    expect(invoiceExtraDutyRate("u", guard, { unitCode: "CLI1474", designationName: "Security Guard" })).toBeNull();
  });
});
