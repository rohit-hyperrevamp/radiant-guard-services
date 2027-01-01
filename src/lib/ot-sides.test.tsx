import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OtSides } from "@/components/contracts/OtSides";
import { billingHoursFormula, billingOtMethod, billingOtPerDuty, readBillingHoursFormula, salaryOtPerDuty, type BillingOtInput } from "./ot-sides";
import { computeWages } from "./payroll-calc";
import { applyRateRevisionsWith, payrollRateSegmentsWith } from "./rate-revisions";
import { normalizeSalaryOt, salaryLinesFromJson, salaryLinesToJson, salaryOtFields, toSalaryRow } from "./salary-structure";
import { cloneSalaryLines, contractResourceToRow, mapContractResourceRow, settleSalaryLines, withOtTicks } from "./contract-lines";
import { datedOtColumns, rolePatch } from "./contract-role-change";

// Owner's example: client billed ₹1,200 a day, guard paid ₹960 a day, 8-hour post, 4 hours of OT (= half an OT duty).
const lines = [{ name: "Basic", amount: 24960, includeInOt: true }];
const bill = (p: Partial<BillingOtInput> = {}): BillingOtInput => ({ basis: "components", hourlyRate: "", hourlyEsic: "", formula: "", dayFormula: "", monthly: 31200, days: 26, components: lines, ...p });
const row = (ot?: unknown, extra: Record<string, unknown> = {}) => ({
  id: "r1", designation_id: "d", shift_hours: 8, components: lines, benefits: [], deductions: [], employer_contributions: [],
  ot_basis: "gross", ot_multiplier: 1, ot_formula: null, ot_hourly_rate: null, ot_hourly_esic: null, ot_esi: null, invoice_ed_rate_formula: null,
  salary_structure: { components: lines, benefits: [], deductions: [], employer_contributions: [], ...(ot ? { ot } : {}) }, ...extra,
});
const payOt = (r: Record<string, unknown>) => {
  const w = computeWages({ pDays: 26, otHours: 4, otDays: 0.5, phDays: 0, otherPaidDays: 0, tDays: 26.5 } as never, {
    designationId: "d", components: r.components, benefits: [], deductions: [], employerContributions: [],
    otBasis: r.ot_basis, otMultiplier: r.ot_multiplier, otFormula: r.ot_formula, otHourlyRate: r.ot_hourly_rate, otShiftHours: 8,
    payrollDayBase: { method: "fixed_days", fixedDays: 26 }, ...salaryOtFields(r.salary_ot),
  } as never, 30, {} as never);
  return w.components.find((c) => c.name === "Extra Duty")?.amount ?? 0;
};

describe("OT for the bill and OT for the salary are separate", () => {
  it("same for both by default: the guard's OT is what it was", () => {
    expect((toSalaryRow(row()) as Record<string, unknown>).salary_ot).toBeNull();
    expect(payOt(toSalaryRow(row()))).toBe(480); // 960 a day × half a duty
  });
  it("owner's example: client ₹1,200 ÷ 8 = ₹150 an hour → ₹600; guard ₹960 ÷ 12 = ₹80 an hour → ₹320", () => {
    const b = bill({ formula: billingHoursFormula(8, 8, "") });
    expect(billingOtPerDuty(b, 8)! / 8).toBe(150);
    expect(billingOtPerDuty(b, 8)! * 0.5).toBe(600);
    const r = toSalaryRow(row({ basis: "components", multiplier: 1, hours: 12 }));
    expect(payOt(r)).toBe(320);
    expect(r.ot_basis).toBe("gross"); // the bill's setting is not touched
  });
  it("a fixed rate per hour, double rate and a formula pay as set", () => {
    expect(payOt(toSalaryRow(row({ basis: "hourly", hourlyRate: 75 })))).toBe(300);
    expect(payOt(toSalaryRow(row({ basis: "gross", multiplier: 2 })))).toBe(960);
    expect(payOt(toSalaryRow(row({ basis: "formula", formula: "basic / payroll_days / 2" })))).toBe(240);
    expect(salaryOtPerDuty(normalizeSalaryOt({ basis: "gross", multiplier: 2 })!, lines, 26, 8)).toBe(1920);
  });
  it("a bill on its own rate per hour leaves the guard's separate OT alone", () => {
    expect(payOt(toSalaryRow(row({ basis: "gross", multiplier: 1 }, { ot_basis: "hourly", ot_hourly_rate: 150 })))).toBe(480);
    expect(payOt(toSalaryRow(row(undefined, { ot_basis: "hourly", ot_hourly_rate: 150 })))).toBe(600); // still common
  });
  it("months before the change keep the old OT, later ones the new", () => {
    const role = toSalaryRow(row({ basis: "hourly", hourlyRate: 75 }));
    const rev = (id: string, from: string | null, to: string | null, r: Record<string, unknown>) => ({ ...toSalaryRow(r), id, resource_id: "r1", status: to ? "expired" : "approved", effective_from: from, effective_to: to });
    const revs = [rev("old", null, "2026-12-31", row(undefined, { ot_basis: null })), rev("new", "2027-01-01", null, row({ basis: "hourly", hourlyRate: 75 }, { ot_basis: null }))] as never;
    expect(payOt(applyRateRevisionsWith([role], revs, "2026-12-01", "2026-12-31")[0])).toBe(480);
    expect(payOt(applyRateRevisionsWith([role], revs, "2027-01-01", "2027-01-31")[0])).toBe(300);
    expect(payrollRateSegmentsWith([role], revs, "2026-12-21", "2027-01-20").get("r1")!.map((s) => payOt(s.values))).toEqual([480, 300]);
  });
  it("an old window billed without a formula stays without it", () => {
    const role = row(undefined, { invoice_ed_rate_formula: "150 * 8" });
    const revs = [{ ...role, id: "o", resource_id: "r1", status: "expired", effective_from: null, effective_to: "2026-12-31", ot_basis: null, invoice_ed_rate_formula: "" }] as never;
    expect(applyRateRevisionsWith([role], revs, "2026-12-01", "2026-12-31")[0].invoice_ed_rate_formula).toBeNull();
    expect(applyRateRevisionsWith([role], revs, "2027-01-01", "2027-01-31")[0].invoice_ed_rate_formula).toBe("150 * 8");
  });
});

describe("the contract editor keeps both", () => {
  const ot = { basis: "gross" as const, multiplier: 1, formula: null, hourlyRate: null, hours: 12 };
  it("survives opening, copying, working out and saving", () => {
    const s = salaryLinesFromJson(row(ot))! as never as Parameters<typeof cloneSalaryLines>[0];
    expect(cloneSalaryLines(s).ot).toEqual(ot);
    expect(settleSalaryLines(s, []).lines.ot).toEqual(ot);
    expect(salaryLinesToJson(s)!.ot).toEqual(ot);
    expect("ot" in salaryLinesToJson({ ...s, ot: null })!).toBe(false);
    expect((contractResourceToRow(mapContractResourceRow(row(ot))) as unknown as { salary_structure: { ot: unknown } }).salary_structure.ot).toEqual(ot);
  });
  it("the bill's OT ticks no longer reach the guard once separate", () => {
    const s = salaryLinesFromJson(row(ot))! as never as Parameters<typeof cloneSalaryLines>[0];
    expect(withOtTicks(s, ["Basic"], false)!.components[0].includeInOt).toBe(true);
    expect(withOtTicks({ ...s, ot: null }, ["Basic"], false)!.components[0].includeInOt).toBe(false);
  });
  it("changing one side sends only that side to the rate", () => {
    const a = mapContractResourceRow(row());
    const salary = rolePatch(a, mapContractResourceRow(row(ot)))!;
    expect(Object.keys(salary)).toEqual(["salary_structure"]);
    expect(rolePatch(a, mapContractResourceRow(row(undefined, { invoice_ed_rate_formula: "150 * 8" })))).toEqual({ invoice_ed_rate_formula: "150 * 8" });
    expect(datedOtColumns(a, a, {})).toEqual({});
    expect(datedOtColumns({ ...a, otBasis: "hourly", otHourlyRate: 150 }, a, {})).toMatchObject({ ot_basis: "hourly", ot_hourly_rate: 150 });
  });
  it("reads the bill's choice back and shows both results", () => {
    expect(readBillingHoursFormula(billingHoursFormula(8, 12, "545.24", 2), 12, "545.24")).toEqual({ hours: 8, times: 2 });
    expect(billingOtMethod(bill({ formula: "ot_wage / 26 * 2" }), 8)).toBe("formula");
    expect(billingOtMethod(bill({ basis: "gross" }), 8)).toBe("day");
    const html = renderToStaticMarkup(<OtSides separate onSeparate={() => {}} canEdit shiftHours={8} billing={bill({ formula: billingHoursFormula(8, 8, "") })} onBilling={() => {}}
      salary={ot} salaryComponents={lines} salaryDays={26} onSalary={() => {}} onSalaryTick={() => {}} />);
    expect(html).toContain("₹150.00"); expect(html).toContain("₹80.00");
  });
});
