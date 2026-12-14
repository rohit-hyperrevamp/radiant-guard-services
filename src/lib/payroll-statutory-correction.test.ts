import { describe, expect, it } from "vitest";
import { isStatutoryOnlyChange } from "./payroll-statutory-correction";

const base = {
  paidDaysBefore: 12,
  paidDaysAfter: 12,
  earningsBefore: [{ name: "Basic", amount: 5424 }, { name: "DA", amount: 546 }],
  earningsAfter: [{ name: "Basic", amount: 5424 }, { name: "DA", amount: 546 }],
  deductionsBefore: [{ name: "PF", amount: 716 }, { name: "Professional Tax", amount: 200 }],
  deductionsAfter: [{ name: "PF", amount: 716 }, { name: "Professional Tax", amount: 0 }],
  employerBefore: [{ name: "Management Fee", amount: 300 }],
  employerAfter: [{ name: "Management Fee", amount: 300 }],
};

describe("isStatutoryOnlyChange", () => {
  it("accepts a PT refund with pay unchanged", () => {
    expect(isStatutoryOnlyChange(base)).toBe(true);
  });
  it("accepts a new EE ESIC line", () => {
    expect(isStatutoryOnlyChange({ ...base, deductionsAfter: [...base.deductionsBefore, { name: "EE ESIC 0.75%", amount: 45 }] })).toBe(true);
  });
  it("rejects when wages move", () => {
    expect(isStatutoryOnlyChange({ ...base, earningsAfter: [{ name: "Basic", amount: 5500 }, { name: "DA", amount: 546 }] })).toBe(false);
  });
  it("rejects when paid days move", () => {
    expect(isStatutoryOnlyChange({ ...base, paidDaysAfter: 13 })).toBe(false);
  });
  it("rejects a non-statutory deduction change", () => {
    expect(isStatutoryOnlyChange({ ...base, deductionsAfter: [...base.deductionsAfter, { name: "Uniform", amount: 100 }] })).toBe(false);
  });
  it("rejects when nothing statutory moved", () => {
    expect(isStatutoryOnlyChange({ ...base, deductionsAfter: base.deductionsBefore })).toBe(false);
  });
});
