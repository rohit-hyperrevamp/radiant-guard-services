import { describe, expect, it } from "vitest";
import { applyGuardMonthLimits } from "./guard-duty-count";
import { computeContractRateSegments, lineMonthlyLimit } from "./payroll-rate-segments";
import { deferredEarned } from "./salary-structure";

// A rate revision starting mid-month splits the month into two rate windows. Each window is worked
// out on its own duties, so the PF ceiling (₹15,000 → 13% = ₹1,950) must hold for the month as a whole.
const dates = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
const role = (basic: number) => ({
  name: "Security Guard",
  payrollDayBase: { method: "actual_days" },
  components: [{ name: "Basic", amount: basic, calcType: "fixed" }],
  benefits: [],
  deductions: [{ name: "PF", amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: "min(basic, 15000) * 0.12" }],
  employerContributions: [
    { name: "ER EPF 13% (Gross-HRA-Tech, cap 15000)", amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: "min(gross, 15000) * 0.13" },
    { name: "ER ESIC 3.25%", amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression: "gross * 0.0325" },
  ],
});
const totals = (from: string, to: string) => {
  const n = dates.filter((d) => d >= from && d <= to).length;
  return { pDays: n, otHours: 0, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: n };
};
const run = (segments: { from: string; to: string; basic: number }[]) =>
  computeContractRateSegments({
    segments: segments.map((s) => ({ from: s.from, to: s.to, resource: role(s.basic) as never })),
    periodDates: dates,
    options: { savedContractOnly: true } as never,
    totalsForWindow: totals,
  });
const line = (r: ReturnType<typeof run>, side: "deductions" | "employerContributions", re: RegExp) =>
  r.wages?.[side].find((l) => re.test(l.name))?.amount;

describe("monthly limits across a mid-month rate change", () => {
  it("finds the limit a formula saturates at", () => {
    expect(lineMonthlyLimit({ name: "ER EPF", formulaMode: "advanced", formulaExpression: "min(gross - hra, 15000) * 0.13" })).toBe(1950);
    expect(lineMonthlyLimit({ name: "ER ESIC", formulaMode: "advanced", formulaExpression: "gross * 0.0325" })).toBe(0);
    expect(lineMonthlyLimit({ name: "ESI", formulaMode: "advanced", formulaExpression: "if(gross > 21000, 0, min(gross, 21000) * 0.0075)" })).toBe(0);
  });

  it("holds PF at the month's ceiling when both windows are under it but the month is over", () => {
    const r = run([{ from: dates[0], to: dates[14], basic: 16000 }, { from: dates[15], to: dates[29], basic: 17000 }]);
    expect(r.wages?.earnedGross).toBe(16500);
    expect(line(r, "employerContributions", /EPF/)).toBe(1950);
    expect(line(r, "deductions", /PF/)).toBe(1800);
    // lines without a monthly limit still add up window by window
    expect(line(r, "employerContributions", /ESIC/)).toBeCloseTo(16500 * 0.0325, 2);
    expect(r.wages?.netPay).toBe(16500 - 1800);
  });

  it("matches a single-rate month exactly", () => {
    const one = run([{ from: dates[0], to: dates[29], basic: 16500 }]);
    expect(line(one, "employerContributions", /EPF/)).toBe(1950);
  });

  it("leaves a month under the ceiling untouched", () => {
    const r = run([{ from: dates[0], to: dates[14], basic: 12000 }, { from: dates[15], to: dates[29], basic: 13000 }]);
    expect(line(r, "employerContributions", /EPF/)).toBe(12500 * 0.13);
  });

  it("drops ESIC for a month above ₹21,000 even when each half is below it", () => {
    const esiRole = (basic: number) => ({
      ...role(basic),
      deductions: [{ name: "EE ESIC 0.75%", amount: 0, calcType: "percentage", capAmount: 21000, formulaMode: "advanced", formulaExpression: "gross * 0.0075" }],
      employerContributions: [{ name: "ER ESIC 3.25%", amount: 0, calcType: "percentage", capAmount: 21000, formulaMode: "advanced", formulaExpression: "gross * 0.0325" }],
    });
    const go = (a: number, b: number) => computeContractRateSegments({
      segments: [{ from: dates[0], to: dates[14], resource: esiRole(a) as never }, { from: dates[15], to: dates[29], resource: esiRole(b) as never }],
      periodDates: dates, options: { savedContractOnly: true } as never, totalsForWindow: totals,
    });
    const over = go(22000, 24000); // month 23,000 — halves 11,000 + 12,000
    expect(over.wages?.earnedGross).toBe(23000);
    expect(line(over, "deductions", /ESIC/)).toBe(0);
    expect(line(over, "employerContributions", /ESIC/)).toBe(0);
    const under = go(18000, 20000); // month 19,000 stays in ESIC
    expect(line(under, "employerContributions", /ESIC/)).toBeCloseTo(19000 * 0.0325, 2);
  });

  const pfOnly = (formulaExpression: string, a: number, b: number, name = "EE PF") => {
    const r = computeContractRateSegments({
      segments: [[0, 14, a], [15, 29, b]].map(([x, y, basic]) => ({ from: dates[x!]!, to: dates[y!]!, resource: { ...role(basic!), deductions: [{ name, amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression }], employerContributions: [] } as never })),
      periodDates: dates, options: { savedContractOnly: true } as never, totalsForWindow: totals,
    });
    return r.wages?.deductions[0]?.amount;
  };
  it("recognises a PF limit written with if(...)", () => {
    const limit = (formulaExpression: string, name = "EE PF") => lineMonthlyLimit({ name, formulaMode: "advanced", formulaExpression });
    expect(limit("if(basic+da>15000, 1800, (basic+da)*0.12)")).toBe(1800);
    expect(limit("if(basic + da <= 15000, (basic + da) * 0.12, 15000 * 0.12)")).toBe(1800);
    expect(limit("if(gross-hra>15000, 15000, gross-hra)*0.13")).toBe(1950);
    // Not a limit: keeps growing, stops altogether, or drops to less than it charged before.
    expect(limit("if(basic>15000, basic*0.10, basic*0.12)")).toBe(0);
    expect(limit("if(basic>15000, 0, basic*0.12)")).toBe(0);
    expect(limit("if(basic>15000, 500, basic*0.12)")).toBe(0);
    // Only PF is read this way: a PT slab or an ESIC formula with if(...) is untouched.
    expect(limit("if(gross>10000, 200, 0)", "Professional Tax")).toBe(0);
  });
  it("holds an if(...) PF limit across a mid-month rate change", () => {
    const pf = "if(basic+da>15000, 1800, (basic+da)*0.12)";
    expect(pfOnly(pf, 16000, 17000)).toBe(1800); // 8,000 + 8,500 = 16,500 in the month
    expect(pfOnly(pf, 12000, 13000)).toBe(1500); // 12,500 in the month: unchanged
  });
  it("shares an if(...) PF limit between a guard's sites like a min(...) one", () => {
    const at = (formulaExpression: string) => {
      const wages = { components: [{ name: "Basic", amount: 12000 }], deductions: [{ name: "EE PF", amount: 1440, formulaMode: "advanced", formulaExpression }], employerContributions: [], earnedGross: 12000 } as never as Parameters<typeof applyGuardMonthLimits>[0];
      applyGuardMonthLimits(wages, role(24000) as never, { share: 0.5, isMain: true });
      return wages.deductions[0]?.amount;
    };
    expect(at("min(basic, 15000) * 0.12")).toBe(900);
    expect(at("if(basic > 15000, 1800, basic * 0.12)")).toBe(900);
  });
  it("tests an ESIC limit written in the formula on the whole month", () => {
    const esi = "if(gross > 21000, 0, gross * 0.0075)";
    expect(pfOnly(esi, 22000, 24000, "EE ESIC")).toBe(0); // 11,000 + 12,000 = 23,000
    expect(pfOnly(esi, 18000, 20000, "EE ESIC")).toBe(142.5); // 19,000: unchanged
  });
});

it("yearly bonus builds up over every rate window of the month, not only the first", () => {
  const bonus = { name: "Bonus", amount: 0, payout: "yearly" as const, formulaMode: "advanced", formulaExpression: "basic * 0.1" };
  const flat = { name: "Leave pay", amount: 600, payout: "yearly" as const };
  const r = computeContractRateSegments({
    segments: [{ from: dates[0], to: dates[9], basic: 12000 }, { from: dates[10], to: dates[29], basic: 15000 }]
      .map((s) => ({ from: s.from, to: s.to, resource: { ...role(s.basic), salaryDeferred: [bonus, flat] } as never })),
    periodDates: dates, options: { savedContractOnly: true } as never, totalsForWindow: totals,
  });
  // 12,000 × 10/30 + 15,000 × 20/30 = 14,000 → 10% = 1,400; the fixed line = one full month.
  expect(deferredEarned([bonus, flat], r.wages).map((l) => l.amount)).toEqual([1400, 600]);
});
