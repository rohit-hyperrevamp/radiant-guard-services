import { describe, expect, it } from "vitest";
import { applyEmployeeAdditions, applyEsiToWageComputation, applyLwfToWageComputation, applyPtToWageComputation } from "./payroll-calc";
import { payrollPeriodForMonth } from "./payroll-period";
import { tallyVoucherNo } from "./tally-billing";
import { tripKm } from "./spend-history";

const OLD = "amendment v2 (2026-12) — previous period";
const wages = (deductions: { name: string; amount: number; [k: string]: unknown }[], gross = 18200) => ({
  components: [{ name: "Basic", amount: gross }], deductions, employerContributions: [], earnedGross: gross, totalDeductions: 0,
  totalEmployerContributions: 0, netPay: gross, employerCost: gross, baseDays: 26,
}) as unknown as Parameters<typeof applyPtToWageComputation>[0];
const line = (w: { deductions: { name: string; amount: number }[] }, name: string) => w.deductions.find((d) => d.name === name)?.amount;

describe("corrections of an earlier month on the next payslip (review 1-Jan)", () => {
  it("PT and LWF refunds are paid, and this month's PT / LWF stays", () => {
    const w = applyLwfToWageComputation(applyPtToWageComputation(wages([
      { name: "Professional Tax", amount: 0 }, { name: "EE LWF", amount: 0 },
      { name: `Professional Tax — ${OLD}`, amount: -200 }, { name: `EE LWF — ${OLD}`, amount: -25 },
    ]), 200), { employee: 25, employer: 0, applies: true });
    expect(w.deductions.map((d) => d.amount)).toEqual([200, 25, -200, -25]);
    expect(w.netPay).toBe(18200);
  });
  it("the ESIC correction is never replaced by this month's ESIC", () => {
    const esi = { name: "EE ESIC 0.75%", amount: 136.5, calcType: "percentage", percentage: 0.75, capAmount: 21000, formulaMode: "advanced", formulaExpression: "gross*0.0075" };
    const w = applyEsiToWageComputation(wages([esi, { name: `EE ESIC 0.75% — ${OLD}`, amount: 5.25 }]));
    expect(w.deductions.map((d) => d.amount)).toEqual([136.5, 5.25]);
    // The arrears of ₹700 bring that 5.25 themselves: this month's ESIC stays on this month's pay.
    const a = applyEmployeeAdditions(wages([esi, { name: `EE ESIC 0.75% — ${OLD}`, amount: 5.25 }]), [{ name: `Gross arrears — ${OLD}`, amount: 700, mode: "lumpsum" }] as never, 26).wages;
    expect(line(a, "EE ESIC 0.75%")).toBe(136.5);
    expect(a.netPay).toBe(18200 + 700 - 136.5 - 5.25);
  });
});

describe("dates across the year end and February (review 1-Jan)", () => {
  const w = (windowStartDay: number, windowEndDay: number) => ({ windowStartDay, windowEndDay }) as never;
  it("29 to 28: no day belongs to two periods in a 28-day February", () => {
    expect(payrollPeriodForMonth(2027, 1, w(29, 28))).toMatchObject({ start: "2027-01-29", end: "2027-02-28" });
    expect(payrollPeriodForMonth(2027, 2, w(29, 28))).toMatchObject({ start: "2027-03-01", end: "2027-03-28" });
    expect(payrollPeriodForMonth(2028, 2, w(29, 28))).toMatchObject({ start: "2028-02-29", end: "2028-03-28" });
    expect(payrollPeriodForMonth(2027, 2, w(21, 20))).toMatchObject({ start: "2027-02-21", end: "2027-03-20" });
  });
  it("Tally voucher carries the financial year of the invoice", () => {
    expect(tallyVoucherNo("CLI100", "2026-12-01")).toBe("DEC26-27CLI100");
    expect(tallyVoucherNo("CLI100", "2027-01-01")).toBe("JAN26-27CLI100");
    expect(tallyVoucherNo("CLI100", "2027-04-01")).toBe("APR27-28CLI100");
  });
  it("a trip without odometer readings shows the route's kilometres", () => {
    expect(tripKm(null, null, "23.4")).toBe(23.4);
    expect(tripKm(1000, 1038, 50)).toBe(38);
  });
});
