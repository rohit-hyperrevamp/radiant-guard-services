import { describe, expect, it } from "vitest";
import { dailyRate, deductionSummary, mergePayRows, musterGrid, periodDays, ruleSetForState, specialDeductions, wageSplit, REGISTER_FORMS } from "./site-registers";

describe("site registers", () => {
  it("picks the Maharashtra form set only for Maharashtra sites", () => {
    expect(ruleSetForState("Maharashtra")).toBe("maharashtra");
    expect(ruleSetForState("Karnataka")).toBe("central");
    expect(REGISTER_FORMS.central.muster.form).toBe("FORM XVI");
    expect(REGISTER_FORMS.maharashtra.slip.form).toBe("FORM XV");
  });

  it("period days cross the month end", () => {
    const d = periodDays("2026-08-21", "2026-09-20");
    expect(d.length).toBe(31);
    expect(d[0]).toBe("2026-08-21");
    expect(d[30]).toBe("2026-09-20");
  });

  it("muster keeps real codes and puts Extra Duty on its own row (ED-only day stays blank)", () => {
    const dates = ["2026-09-01", "2026-09-02"];
    const g = musterGrid(dates, [
      { candidate_id: "a", entry_date: "2026-09-01", code: "P", ot_hours: 0 },
      { candidate_id: "a", entry_date: "2026-09-01", code: null, ot_hours: 0.5 },
      { candidate_id: "a", entry_date: "2026-09-02", code: "", ot_hours: 1 },
    ]).get("a")!;
    expect(g.codes).toEqual(["P", ""]);
    expect(g.ed).toEqual([0.5, 1]);
  });

  it("wage split, daily rate and deductions come straight from payroll lines", () => {
    const row = mergePayRows([
      { candidateId: "a", employeeCode: "43984", name: "X", paidDays: 26, edDays: 0, gross: 0, netPay: 0, earnings: [{ name: "Basic", amount: 11466 }, { name: "DA", amount: 1573 }], deductions: [{ name: "PF", amount: 1565 }] },
      { candidateId: "a", employeeCode: "43984", name: "X", paidDays: 1, edDays: 1, gross: 0, netPay: 0, earnings: [{ name: "Extra Duty", amount: 501.5 }, { name: "HRA 5% (Basic+DA)", amount: 651.95 }], deductions: [{ name: "Fine", amount: 250 }] },
    ])[0];
    expect(row.paidDays).toBe(27);
    expect(wageSplit(row.earnings)).toMatchObject({ basic: 11466, da: 1573, overtime: 501.5, other: 651.95 });
    expect(dailyRate(row)).toBe(501.5);
    expect(deductionSummary(row.deductions)).toEqual({ total: 1815, detail: "PF 1565, Fine 250" });
    expect(specialDeductions([row], "fines")).toHaveLength(1);
    expect(specialDeductions([row], "advances")).toHaveLength(0);
  });
});
