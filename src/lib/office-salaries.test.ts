import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deductionNames, officeSalary } from "./office-salaries";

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
  // 30-Dec: a fixed office id hid every Field Officer of the other own offices, and totals paid own offices from contract rates.
  it("own offices follow the site switch in payroll, never a fixed id", () => {
    const src = readFileSync("src/lib/payroll-engine.ts", "utf8");
    expect(src).not.toMatch(/FO_HOME_UNIT_ID/);
    expect(src).toContain('.eq("is_billable", false)');
  });
});
