import { describe, expect, it } from "vitest";
import { roleBillingCompare, roleBillingLines, roleCompareTotal, roleLineBreakdown } from "./role-billing-compare";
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

describe("line-by-line breakdown (owner 18-Dec)", () => {
  const helpers = { isReliever: (l: { name?: unknown }) => /reliev/i.test(String(l.name)), isFee: (l: { name?: unknown }) => /management fee/i.test(String(l.name)), nameOf: (n: string) => n };
  const lines = roleBillingLines(
    {
      components: [{ name: "Basic", amount: 15000 }, { name: "DA", amount: 5000 }],
      employerContributions: [{ name: "ER PF", amount: 1800 }, { name: "Reliever Charges", amount: 3634 }, { name: "Management Fee", amount: 1000 }],
    },
    26434.4,
    helpers,
  );
  it("lists the bill lines in order and keeps rounding so they add up to the monthly bill", () => {
    expect(lines.map((l) => [l.name, l.section, l.monthly])).toEqual([
      ["Basic", "earning", 15000], ["DA", "earning", 5000], ["ER PF", "employer", 1800],
      ["Reliever Charges", "reliever", 3634], ["Management Fee", "fee", 1000], ["Rounding", "rounding", 0.4],
    ]);
  });
  it("standard = people × standard duties per line; actual = duties from attendance per line; extra on the bill is shown apart", () => {
    // 2 guards × 26 duties at 26434.40/26 a duty; attendance 50 duties, bill 52,000 (some ED at a higher rate).
    const dayRate = 26434.4 / 26;
    const compare = { key: "g", name: "Guard", people: 2, actualPeople: 2, dutiesPerPerson: 26, dayRate, monthlyRate: 26434.4, standardDuties: 52, standardAmount: 52868.8, actualDuties: 50, actualAmount: 52000, actualCost: 0 };
    const rows = roleLineBreakdown([{ compare, lines }]);
    const basic = rows.find((r) => r.name === "Basic")!;
    expect(basic.standard).toBe(30000);
    expect(basic.actual).toBeCloseTo(15000 / 26 * 50, 1);
    const actualSum = rows.reduce((s, r) => s + (r.actual ?? 0), 0);
    expect(actualSum).toBeCloseTo(52000, 1);
    expect(rows.at(-1)!.name).toBe("Other on the bill");
    expect(rows.reduce((s, r) => s + r.standard, 0)).toBeCloseTo(52868.8, 1);
  });
  it("All adds the roles up by line name; before attendance the actual column is empty", () => {
    const c = (k: string, people: number) => ({ key: k, name: k, people, actualPeople: 0, dutiesPerPerson: 26, dayRate: 1000, monthlyRate: 26000, standardDuties: people * 26, standardAmount: people * 26000, actualDuties: null, actualAmount: null, actualCost: null });
    const l = [{ name: "Basic", section: "earning" as const, monthly: 26000 }];
    const rows = roleLineBreakdown([{ compare: c("a", 1), lines: l }, { compare: c("b", 2), lines: l }]);
    expect(rows).toEqual([{ key: "earning|basic", name: "Basic", section: "earning", standard: 78000, actual: null }]);
  });
});

describe("roleLineBreakdown to the paisa", () => {
  it("lines add up to the bill when the shares do not divide evenly", () => {
    const amounts = [12000, 3000, 800, 1200, 300, 300, 1800, 150, 12.5, 487.5, 900, 150, 1500, 200, 600, 450, 2150];
    const monthly = amounts.reduce((s, a) => s + a, 0);
    const compare = { standardAmount: monthly * 4, dayRate: monthly / 26, actualDuties: 88, actualAmount: Math.round((monthly / 26) * 88 * 100) / 100 };
    const rows = roleLineBreakdown([
      { compare: compare as never, lines: amounts.map((a, i) => ({ name: `L${i}`, section: "earning" as const, monthly: a })) },
    ]);
    const sum = (f: (r: (typeof rows)[number]) => number) => Math.round(rows.reduce((s, r) => s + f(r), 0) * 100) / 100;
    expect(sum((r) => r.actual ?? 0)).toBe(compare.actualAmount);
    expect(sum((r) => r.standard)).toBe(compare.standardAmount);
    expect(rows.some((r) => r.section === "other")).toBe(false);
  });
});
