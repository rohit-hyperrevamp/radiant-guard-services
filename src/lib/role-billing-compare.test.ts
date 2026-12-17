import { describe, expect, it } from "vitest";
import { roleBillingCompare, roleCompareTotal } from "./role-billing-compare";
import { periodDateList } from "./mis-billing";

const fixed26 = { method: "fixed_days" as const, fixedDays: 26 };
const dates = periodDateList("2026-10-26", "2026-11-25");

describe("roleBillingCompare", () => {
  const rates = [
    { designationId: "sg", designationName: "Security Guard", quantity: 2, billRate: 30000, billingDayBase: fixed26, payrollDayBase: null },
    { designationId: "sup", designationName: "Supervisor", quantity: 1, billRate: 39000, billingDayBase: fixed26, payrollDayBase: null },
  ];
  it("standard = people × duties per person, actual blank before attendance", () => {
    const rows = roleBillingCompare(rates, null, dates);
    const sg = rows.find((r) => r.key === "sg")!;
    expect(sg.dutiesPerPerson).toBe(26);
    expect(sg.standardDuties).toBe(52);
    expect(sg.standardAmount).toBe(60000);
    expect(sg.dayRate).toBeCloseTo(1153.85, 2);
    expect(sg.actualAmount).toBeNull();
    const all = roleCompareTotal(rows);
    expect(all.standardDuties).toBe(78);
    expect(all.standardAmount).toBe(99000);
    expect(all.actualAmount).toBeNull();
  });
  it("actual from attendance per role; unworked roles become 0; off-contract roles listed", () => {
    const rows = roleBillingCompare(rates, [
      { designationId: "sg", designationName: "Security Guard", billedDays: 26, invoiceAmount: 30000, payrollAmount: 20000, employerCost: 3000 },
      { designationId: "sg", designationName: "Security Guard", billedDays: 20, invoiceAmount: 23076.92, payrollAmount: 15000, employerCost: 2000 },
      { designationId: "x", designationName: "Lady Guard", billedDays: 3, invoiceAmount: 0, payrollAmount: 2000, employerCost: 0 },
    ], dates);
    const sg = rows.find((r) => r.key === "sg")!;
    expect(sg.actualDuties).toBe(46);
    expect(sg.actualAmount).toBe(53076.92);
    expect(sg.actualCost).toBe(40000);
    expect(rows.find((r) => r.key === "sup")!.actualAmount).toBe(0);
    expect(rows.find((r) => r.key === "x")!.offContract).toBe(true);
    expect(roleCompareTotal(rows).actualDuties).toBe(49);
  });
});

describe("roleBillingCompare while the period runs", () => {
  it("pro-rates standard by the share of days passed", () => {
    const rows = roleBillingCompare(
      [{ designationId: "sg", designationName: "Security Guard", quantity: 2, billRate: 30000, billingDayBase: { method: "fixed_days" as const, fixedDays: 26 }, payrollDayBase: null }],
      null, periodDateList("2026-10-26", "2026-11-25"), 0.5,
    );
    expect(rows[0].standardDuties).toBe(26);
    expect(rows[0].standardAmount).toBe(30000);
  });
});
