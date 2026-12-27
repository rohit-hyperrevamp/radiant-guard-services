import { describe, expect, it } from "vitest";
import { whyCannotGenerate, whyEsicLimit, whyNoTotal, whyPayLineZero, whyPayrollLocked } from "./why";

const earn = [{ name: "Basic", amount: 13266 }, { name: "DA", amount: 3900 }, { name: "HRA", amount: 2574.9 }, { name: "CCA", amount: 1800 }, { name: "Bonus", amount: 3746.56 }];
const esic = { name: "ESIC", amount: 128.75, capAmount: 21000, formulaExpression: "(basic + da) * 0.0075" };
const onBasicDa = { ...esic, esiLimitOn: ["basic", "da"], esiLimitBasis: "payrate" };

describe("why: ESIC limit", () => {
  it("full gross above the limit explains the zero with both amounts", () => {
    const w = whyEsicLimit({ deductions: [esic], employerContributions: [], rateLines: earn })!;
    expect(w.why[0]).toContain("₹21,000");
    expect(w.why[0]).toContain("the full gross, which is ₹25,287.46");
    expect(w.fix).toContain("Basic + DA");
  });
  it("says nothing when the limit is tested on Basic + DA and is not crossed", () => {
    expect(whyEsicLimit({ deductions: [onBasicDa], employerContributions: [], rateLines: earn })).toBeNull();
  });
  it("names the pay items when their total crosses the limit", () => {
    const w = whyEsicLimit({ deductions: [onBasicDa], employerContributions: [], rateLines: [{ name: "Basic", amount: 20000 }, { name: "DA", amount: 3900 }] })!;
    expect(w.why[0]).toContain("Basic + DA, which is ₹23,900");
  });
  it("Extra Duty never pushes a person over the limit", () => {
    expect(whyEsicLimit({ deductions: [esic], employerContributions: [], rateLines: [], earnedLines: [{ name: "Basic", amount: 18000 }, { name: "Extra Duty", amount: 9000 }] })).toBeNull();
  });
});

describe("why: payslip lines at zero", () => {
  const contract = { components: earn, deductions: [esic, { name: "LWF", amount: 12 }, { name: "PF", amount: 1800 }, { name: "Uniform", amount: 0 }], employerContributions: [] };
  const ask = (names: string[], components: { name: string; amount: number }[]) =>
    whyPayLineZero({ names, side: "deductions", contract, wages: { components, earnedGross: components.reduce((s, c) => s + c.amount, 0) } });
  it("gives each known reason", () => {
    expect(ask(["ESIC"], earn)?.title).toContain("ESIC limit");
    expect(ask(["LWF"], earn)?.title).toContain("not due this month");
    expect(ask(["ESIC"], [{ name: "Extra Duty", amount: 5000 }])?.title).toContain("Only extra duty");
    expect(ask(["PF"], [])?.title).toBe("No pay this month");
    expect(ask(["Uniform"], earn)?.title).toContain("₹0 on the contract");
  });
  it("stays silent when the contract has no such line or the cause is not known", () => {
    expect(ask(["Canteen"], earn)).toBeNull();
    expect(ask(["PF"], earn)).toBeNull();
  });
});

describe("why: totals and buttons", () => {
  it("splits a blocked payroll into its reasons", () => {
    const w = whyNoTotal("Payroll blocked — Security Guard: No salary structure; PF: bonus missing", true);
    expect(w.why).toEqual(["Security Guard: No salary structure", "PF: bonus missing"]);
    expect(whyNoTotal(null, false).title).toContain("being updated");
    expect(whyNoTotal("timeout xyz", true).why).not.toContain("xyz");
  });
  it("invoice button: first blocking reason, none when ready or loading", () => {
    const ok = { attendance: "approved", failed: false, loading: false, unbilled: 0, nothingLeft: false };
    expect(whyCannotGenerate(ok)).toBeNull();
    expect(whyCannotGenerate({ ...ok, loading: true, attendance: null })).toBeNull();
    expect(whyCannotGenerate({ ...ok, attendance: "submitted" })?.fix).toContain("approver");
    expect(whyCannotGenerate({ ...ok, amendment: "open" })?.tone).toBe("stop");
    expect(whyCannotGenerate({ ...ok, amendment: "approved" })).toBeNull();
    expect(whyCannotGenerate({ ...ok, unbilled: 2 })?.title).toContain("no rate");
  });
  it("payroll buttons", () => {
    expect(whyPayrollLocked(0, 5)).toBeNull();
    expect(whyPayrollLocked(3, 5)?.why).toContain("3 items need");
    expect(whyPayrollLocked(0, 0)?.fix).toContain("attendance");
  });
});
