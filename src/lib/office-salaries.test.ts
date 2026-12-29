import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deductionNames, officePaidDays, officeSalary } from "./office-salaries";

const who = { id: "p", employee_code: "100", full_name: "Sample Person", designation: "Executive", office: "Pune" };
describe("office salaries", () => {
  it("shows the saved salary to the paisa, extras by name", () => {
    const r = officeSalary(who, [{ candidate_id: "p", unit_id: null, payroll_day_base_id: "d", benefits: null,
      components: [{ name: "Basic", amount: 16000.4 }, { name: "HRA", amount: "8000.20" }, { name: "Skill Allowance", amount: 1200 }],
      deductions: [{ name: "EE EPF Contribution" }, { name: "EE ESI 0.75% (Basic)" }, { name: "EE Professional Tax" }] }], new Map([["d", "Actual Days in Month"]]));
    expect(r).toMatchObject({ saved: true, basic: 16000.4, hra: 8000.2, other: 1200, otherNames: "Skill Allowance", total: 25200.6, deductions: "PF · ESIC · PT", days: "Actual Days in Month" });
  });
  it("says when no salary is saved", () => {
    expect(officeSalary(who, [], new Map()).saved).toBe(false);
    expect(deductionNames(null)).toBe("");
  });
  it("pays present and leave days; never overtime, absent days or Sundays", () => {
    const codes = [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }, { code: "A", is_paid: false, day_value: 0 },
      { code: "WO", is_paid: true, day_value: 1 }, { code: "CL", is_paid: true, day_value: 1 }, { code: "LWP", is_paid: false, day_value: 1 }];
    const entries = ["P", "P", "A", "WO", "CL", "LWP"].map((code, i) => ({ entry_date: `2026-12-0${i + 1}`, code }));
    // Sheet: 2 present + 1.5 overtime; WO and CL sit in "other paid" days.
    const t = officePaidDays({ pDays: 2, otHours: 1.5, otDays: 1.5, phDays: 1, otherPaidDays: 2, tDays: 4.5 }, entries, codes);
    expect(t).toEqual({ pDays: 3, otHours: 0, otDays: 0, phDays: 1, otherPaidDays: 1, tDays: 4 });
  });
  // 30-Dec: a fixed office id hid every Field Officer of the other own offices, and totals paid own offices from contract rates.
  it("own offices follow the site switch in payroll, never a fixed id", () => {
    const src = readFileSync("src/lib/payroll-engine.ts", "utf8");
    expect(src).not.toMatch(/FO_HOME_UNIT_ID/);
    expect(src).toContain('.eq("is_billable", false)');
  });
});
