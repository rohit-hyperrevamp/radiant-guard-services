import { describe, expect, it } from "vitest";
import { computeWages } from "./payroll-calc";
import { contractBillingTotals } from "./contract-rate-display";
import { isBillingAddOn, isRelieverLine, isMgmtFeeLine } from "./contract-billing-addons";

// Reliever / management fee are add-ons by default; placed as an ordinary line
// (billingAddOn: false) they count exactly like any line of the section they sit in.
const totals = { pDays: 26, phDays: 0, otDays: 0, otHours: 0, otherPaidDays: 0, tDays: 26 };
const base = {
  designationId: "guard", benefits: [], deductions: [], otBasis: "components" as const, otMultiplier: 1,
  payrollDayBase: { method: "fixed_days", fixedDays: 26, weeklyOffDay: null },
};

describe("reliever placement", () => {
  it("a placed line is no longer an add-on; the default still is", () => {
    expect(isRelieverLine({ name: "Reliever Charges" })).toBe(true);
    expect(isBillingAddOn({ name: "Reliever Charges", billingAddOn: false } as never)).toBe(false);
    expect(isMgmtFeeLine({ name: "Management Fee", billing_add_on: false } as never)).toBe(false);
  });

  it("payroll: default reliever is split out, a placed one is a real employer contribution", () => {
    const line = { name: "Reliever Charges", amount: 2000, calcType: "fixed" };
    const addOn = computeWages(totals, { ...base, components: [{ name: "Basic", amount: 12000 }], employerContributions: [line] } as never, 30);
    expect(addOn.billingAddOns?.map((l) => l.name)).toEqual(["Reliever Charges"]);
    expect(addOn.employerContributions.some((l) => l.name === "Reliever Charges")).toBe(false);
    const placed = computeWages(totals, { ...base, components: [{ name: "Basic", amount: 12000 }], employerContributions: [{ ...line, billingAddOn: false }] } as never, 30);
    expect(placed.billingAddOns ?? []).toEqual([]);
    expect(placed.employerContributions.find((l) => l.name === "Reliever Charges")?.amount).toBe(2000);
  });

  it("payroll: a reliever placed in earnings is part of gross", () => {
    const w = computeWages(totals, { ...base, components: [{ name: "Basic", amount: 12000 }, { name: "Reliever Charges", amount: 2000, billingAddOn: false }], employerContributions: [] } as never, 30);
    expect(w.earnedGross).toBe(14000);
  });

  it("billing totals: placed reliever moves from the add-on into gross / contributions", () => {
    const comps = [{ name: "Basic", amount: 12000 }];
    const def = contractBillingTotals({ components: comps, employerContributions: [{ name: "Reliever Charges", amount: 2000 }] } as never);
    expect([def.gross, def.ctc, def.reliever, def.billing]).toEqual([12000, 12000, 2000, 14000]);
    const inGross = contractBillingTotals({ components: [...comps, { name: "Reliever Charges", amount: 2000, billingAddOn: false }], employerContributions: [] } as never);
    expect([inGross.gross, inGross.ctc, inGross.reliever, inGross.billing]).toEqual([14000, 14000, 0, 14000]);
    const inEmployer = contractBillingTotals({ components: comps, employerContributions: [{ name: "Reliever Charges", amount: 2000, billingAddOn: false }] } as never);
    expect([inEmployer.employer, inEmployer.ctc, inEmployer.reliever]).toEqual([2000, 14000, 0]);
  });
});
