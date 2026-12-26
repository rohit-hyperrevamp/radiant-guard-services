import { describe, expect, it } from "vitest";
import { payChange, payChangeTitle, type PaySlipFacts } from "./pay-change";

const slip = (o: Partial<PaySlipFacts>): PaySlipFacts => ({ period_end: "2026-11-20", paid_days: 26, ed_days: 0, gross: 20000, net_pay: 18000, deductions: [{ name: "EPF", amount: 2000 }], ...o });

describe("payChange", () => {
  it("names fewer duties and a new cut, biggest first", () => {
    const c = payChange(slip({ period_end: "2026-12-20", paid_days: 23, gross: 17700, net_pay: 15430, deductions: [{ name: "EPF", amount: 1770 }, { name: "Uniform", amount: 500 }] }), slip({}))!;
    expect(c.diff).toBe(-2570);
    expect(c.reasons).toEqual(["3 fewer duties, earnings ₹2,300 less", "Uniform ₹500 more cut", "EPF ₹230 less cut"]);
    expect(c.unexplained).toBe(false);
    expect(payChangeTitle(c)).toBe("₹2,570 less than Nov");
  });
  it("flags different earnings for the same duties", () => {
    const c = payChange(slip({ gross: 21000.5, net_pay: 19000.5 }), slip({}))!;
    expect(c.unexplained).toBe(true);
    expect(c.reasons).toEqual(["Same duties, earnings ₹1,000.50 more"]);
  });
  it("says nothing changed, and nothing at all without an earlier payslip", () => {
    const c = payChange(slip({}), slip({}))!;
    expect([c.diff, c.reasons, c.unexplained]).toEqual([0, [], false]);
    expect(payChangeTitle(c)).toBe("Same as Nov");
    expect(payChange(slip({}), null)).toBeNull();
  });
  it("adds two lines of the same name and counts overtime duties", () => {
    const c = payChange(slip({ ed_days: 1, gross: 20800, net_pay: 18600, deductions: [{ name: "EPF", amount: 1200 }, { name: "EPF", amount: 1000 }] }), slip({}))!;
    expect(c.reasons).toEqual(["1 more duty, earnings ₹800 more", "EPF ₹200 more cut"]);
  });
});
