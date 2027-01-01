import { describe, expect, it } from "vitest";
import { computePayrollUnitRows as computeRows, type PayrollUnitSource } from "./payroll-engine";
import { withSalaryCopyOfBilling } from "./salary-structure";

// Client payroll pays only the salary structure; these rates' salary = their billing lines.
const computePayrollUnitRows = (input: Parameters<typeof computeRows>[0], src: PayrollUnitSource) =>
  computeRows(input, { ...src, resources: src.resources.map(withSalaryCopyOfBilling), rateRevisions: src.rateRevisions?.map(withSalaryCopyOfBilling) } as PayrollUnitSource);
import { computeWages, type ContractResourceLike } from "./payroll-calc";
import { prepareContractPayrollResource } from "./payroll-contract-rules";

const base: ContractResourceLike = {
  designationId: "guard",
  components: [{ name: "Basic", amount: 26000, includeInOt: true }],
  benefits: [], deductions: [], employerContributions: [],
  payrollDayBase: { method: "fixed_days", fixedDays: 26, weeklyOffDay: null },
};
const totals = { pDays: 13, otDays: 1, otHours: 1, phDays: 0, otherPaidDays: 0, tDays: 14 };
const dates = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);

function fixture(): PayrollUnitSource {
  return {
    primary: [{ id: "person", employee_code: "TEST", full_name: "Payroll test", designation_id: "guard" }],
    secondary: [], linkIds: [], attendedIds: [], people: new Map(), designations: new Map([["guard", "Security Guard"]]),
    entries: dates.slice(0, 13).map((entry_date, i) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: i === 0 ? 1 : 0, shift_hours: 8 })),
    codes: [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }],
    periodContract: { id: "contract", is_internal: false },
    resources: [{ id: "rate", designation_id: "guard", shift_hours: 8, components: base.components, benefits: [], deductions: [], employer_contributions: [], payroll_day_base_id: "days", ot_basis: "components", ot_multiplier: 1 }],
    additions: [{ candidate_id: "person", addition_name: "Pages PH", addition_type_id: "ph", source_kind: "pages_import", amount: 5000, days: 5, installments: 1 }],
    deductions: [{ id: "ded-pages", candidate_id: "person", deduction_name: "Balancing", source_kind: "pages_history", amount: 999, deduction_date: "2026-09-30" }],
    priorAttendance: async () => { throw new Error("Client payroll must not read adjustment carry-forward"); },
    addTypes: [{ id: "ph", code: "paid_holidays" }],
    pdbs: [{ id: "days", method: "fixed_days", fixed_days: 26 }],
    hydrate: () => { throw new Error("Client payroll must use the saved formula, not the latest master"); },
    postingShifts: [],
    employeeWages: [{ candidate_id: "person", designation_id: "guard", components: [{ name: "Basic", amount: 99999 }] }],
    otherSitePt: new Map(), ptAllocated: new Map([["person", 999]]), lwfSites: new Map(),
  };
}
const input = { unitId: "site", start: "2026-09-01", end: "2026-09-30", periodDates: dates, ptState: null, ptPincode: null, epfCapEnabled: true, esiRoundUp: true, woAsPresent: false, unitPh: null, phConfig: null, ptSlabs: [], pincodeRanges: [], lwfRows: [] };

describe("contract-only client payroll", () => {
  it("blocks a role that has no salary structure instead of paying its billing lines", async () => {
    const rows = await computeRows(input, fixture());
    expect(rows[0]?.wages).toBeNull();
    expect(rows[0]?.calculationIssues.some((i) => i.blocking && /No salary structure/.test(i.detail))).toBe(true);
  });

  it("applies a manual incentive and recovers uniform / advance in monthly parts (owner 18-Dec)", async () => {
    const src = fixture();
    src.additions = [{ candidate_id: "person", addition_name: "Incentive", source_kind: "manual", amount: 1000, installments: 1, addition_date: "2026-09-10", counts_for_esi: true }];
    src.deductions = [
      { id: "adv", candidate_id: "person", deduction_name: "Salary Advance", source_kind: "manual", amount: 1500, installments: 1, deduction_date: "2026-09-05" },
      { id: "shirt", candidate_id: "person", deduction_name: "Uniform Shirt", source_kind: "issuance", amount: 900, installments: 3, deduction_date: "2026-08-20" },
    ];
    // One part of the shirt was already taken in August's payslip.
    src.recoveries = [{ deduction_id: "shirt", unit_id: "site", period_start: "2026-08-01", period_end: "2026-08-31", amount: 300 }];
    const rows = await computePayrollUnitRows(input, src);
    const w = rows[0]?.wages;
    expect(w?.earnedGross).toBe(15000);
    expect(w?.deductions.map((d) => [d.name, d.amount])).toEqual([["Uniform Shirt — part 2 of 3", 300], ["Salary Advance", 1500]]);
    expect(w?.totalDeductions).toBe(1800);
    expect(w?.netPay).toBe(13200);
    expect(rows[0]?.recoveries).toEqual([{ id: "shirt", amount: 300 }, { id: "adv", amount: 1500 }]);
    // Recalculating the same month (amendment) does not count its own recovery as already taken.
    src.recoveries.push({ deduction_id: "adv", unit_id: "site", period_start: "2026-09-01", period_end: "2026-09-30", amount: 1500 });
    expect((await computePayrollUnitRows(input, src))[0]?.wages?.totalDeductions).toBe(1800);
  });

  it("payout month: employer cost = pay without the payout + contributions + this month's bonus share", async () => {
    const mar = Array.from({ length: 31 }, (_, i) => `2026-03-${String(i + 1).padStart(2, "0")}`);
    const src = fixture();
    src.additions = []; src.deductions = [];
    src.entries = mar.slice(0, 26).map((entry_date) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: 8 }));
    src.resources = [{ ...src.resources[0]!, salary_structure: { components: [{ name: "Basic", amount: 26000 }, { name: "Bonus", amount: 2000, payout: "quarterly" }], benefits: [], deductions: [], employer_contributions: [] } }];
    const hist = (period_end: string) => ({ payroll_run_id: period_end, candidate_id: "person", version: 1, period_end, deferred: [{ name: "Bonus", amount: 2000, payout: "quarterly" as const }] });
    src.periodicHistory = { history: [hist("2026-01-31"), hist("2026-02-28")], manual: [] };
    const rows = await computeRows({ ...input, start: "2026-03-01", end: "2026-03-31", periodDates: mar }, src);
    const w = rows[0]!.wages!;
    expect(w.earnedGross).toBe(32000); // 26,000 + 6,000 quarter paid out
    expect(w.employerCost).toBe(28000); // 26,000 pay + 2,000 March share; the 6,000 pay-out is not cost again
  });

  it("recovers a debt with no site only at the person's home site", async () => {
    const src = fixture();
    src.deductions = [{ id: "adv", candidate_id: "person", deduction_name: "Advance", source_kind: "manual", amount: 500, installments: 1, deduction_date: "2026-09-05", unit_id: null }];
    expect((await computePayrollUnitRows(input, src))[0]?.wages?.totalDeductions).toBe(500);
    src.primary = [];
    src.attendedIds = ["person"];
    src.people = new Map([["person", { id: "person", employee_code: "TEST", full_name: "Payroll test", designation_id: "guard" }]]);
    expect((await computePayrollUnitRows(input, src))[0]?.wages?.totalDeductions).toBe(0);
  });

  it("ignores Pages records, day adjustments, personal salary and imported PT allocations", async () => {
    const rows = await computePayrollUnitRows(input, fixture());
    const row = rows[0];
    expect(rows).toHaveLength(1);
    expect(row?.wages?.earnedGross).toBe(14000);
    expect(row?.wages?.totalDeductions).toBe(0);
    expect(row?.wages?.netPay).toBe(14000);
    expect(row?.totals.phDays).toBe(0);
    expect(row?.totals.pDays).toBe(13);
  });

  it("applies an identical saved employee PF formula once without modifying the source", async () => {
    const src = fixture();
    const line = { name: "EE EPF", amount: 1800, formulaMode: "advanced", formulaExpression: "min(basic,15000)*0.12", percentage: 12, capAmount: 15000 };
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["deductions"] = [line, { ...line, name: "PF 12%" }];
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.wages?.totalDeductions).toBe(1560);
    expect(rows[0]?.calculationIssues.some((i) => i.kind === "exact_duplicate")).toBe(true);
    expect(raw["deductions"]).toHaveLength(2);
  });

  it("uses the selected PT slab without importing Pages allocations or replacing explicit contract PT", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["deductions"] = [{ name: "Professional Tax", amount: 0 }];
    const ptInput = { ...input, ptState: "Maharashtra", ptSlabs: [{ state: "Maharashtra", region_label: "All Pincodes", salary_min: 10000, salary_max: null, tax_per_month: 200, gender: "all" }] };
    const rows = await computePayrollUnitRows(ptInput, src);
    expect(rows[0]?.wages?.totalDeductions).toBe(200);
    raw["deductions"] = [{ name: "Professional Tax", amount: 150, calcType: "fixed", deductionCalcType: "fixed_amount", contractOverride: true }];
    const fixed = await computePayrollUnitRows(ptInput, src);
    expect(fixed[0]?.wages?.totalDeductions).toBe(150);
  });

  it("reads the contract's ₹200 PT as the full-month figure: a few days' pay falls in its own slab", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["deductions"] = [{ name: "Professional Tax", amount: 200, calcType: "fixed", deductionCalcType: "fixed_amount" }];
    const slab = (salary_min: number, salary_max: number | null, tax_per_month: number) => ({ state: "Maharashtra", region_label: "All Pincodes", salary_min, salary_max, tax_per_month, gender: "male" });
    const ptInput = { ...input, ptState: "Maharashtra", ptSlabs: [slab(0, 7500, 0), slab(7501, 10000, 175), slab(10001, null, 200)] };
    const tax = async (days: number, state = "Maharashtra") => {
      src.entries = dates.slice(0, days).map((entry_date) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: 8 }));
      return (await computePayrollUnitRows({ ...ptInput, ptState: state }, src))[0]?.wages?.totalDeductions;
    };
    expect(await tax(1)).toBe(0); // ₹1,000 earned
    expect(await tax(9)).toBe(175); // ₹9,000 earned
    expect(await tax(13)).toBe(200); // ₹13,000 earned
    expect(await tax(13, "Rajasthan")).toBe(0); // no PT slab in the state
  });

  it("blocks ambiguous repeated PF instead of choosing a formula by assumption", () => {
    const prepared = prepareContractPayrollResource({ ...base, deductions: [
      { name: "EE PF", amount: 1800, formulaExpression: "basic*0.12" },
      { name: "Employee EPF", amount: 1800, formulaExpression: "(basic+da)*0.12" },
    ] });
    expect(prepared.issues.some((i) => i.kind === "possible_duplicate" && i.blocking)).toBe(true);
  });

  it("never substitutes a hidden 26-day divisor when the contract has none", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["payroll_day_base_id"] = null;
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.wages).toBeNull();
    expect(rows[0]?.calculationIssues.some((i) => i.kind === "missing_setting" && i.blocking)).toBe(true);
  });

  it("preserves uncapped saved PF and fixed contract ESI rather than injecting statutory amounts", () => {
    const wages = computeWages(totals, { ...base,
      deductions: [{ name: "EE PF", amount: 3120, formulaMode: "advanced", formulaExpression: "basic*0.12" }],
      employerContributions: [{ name: "ER ESIC", amount: 100, calcType: "fixed", deductionCalcType: "earned_salary" }],
    }, 30, { savedContractOnly: true, epfCapEnabled: true, esiRoundUp: true });
    expect(wages.totalDeductions).toBe(1560);
    expect(wages.totalEmployerContributions).toBe(50);
    const full = computeWages({ ...totals, pDays: 26, otDays: 0, tDays: 26 }, { ...base, deductions: [{ name: "EE PF", amount: 3120, formulaMode: "advanced", formulaExpression: "basic*0.12" }] }, 30, { savedContractOnly: true, epfCapEnabled: true });
    expect(full.totalDeductions).toBe(3120);
  });

  it("uses unique shift rows and one explicit saved PF cap across a person's roles", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    const pf = { name: "EE PF", amount: 1800, formulaMode: "advanced", formulaExpression: "min(basic,15000)*0.12", capAmount: 15000, percentage: 12 };
    raw["deductions"] = [pf];
    src.resources.push({ ...raw, id: "second-shift", shift_hours: 12 });
    src.entries.push(...dates.slice(13, 26).map((entry_date) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: 12 })));
    const rows = await computePayrollUnitRows(input, src);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.rowKey)).size).toBe(2);
    expect(rows.reduce((n, r) => n + (r.wages?.totalDeductions ?? 0), 0)).toBe(1800);
  });

  it("does not mistake employer PF administration or employee/employer sides for duplicate PF", () => {
    const prepared = prepareContractPayrollResource({ ...base,
      deductions: [{ name: "EE PF", amount: 1800 }],
      employerContributions: [{ name: "ER PF", amount: 1950 }, { name: "EPF Admin", amount: 150 }],
    });
    expect(prepared.issues.filter((i) => i.kind.includes("duplicate"))).toHaveLength(0);
  });

  it("applies exact duplicates once on every pay side, retaining all source arrays", () => {
    const salary = { name: "Basic", amount: 26000 };
    const benefit = { name: "Leave Pay", amount: 100 };
    const deduction = { name: "EE ESIC", amount: 75 };
    const employer = { name: "Management Fee", amount: 500 };
    const source = { ...base, components: [salary, { ...salary }], benefits: [benefit, { ...benefit }], deductions: [deduction, { ...deduction }], employerContributions: [employer, { ...employer }] };
    const prepared = prepareContractPayrollResource(source);
    expect(prepared.resource.components).toHaveLength(1);
    expect(prepared.resource.benefits).toHaveLength(1);
    expect(prepared.resource.deductions).toHaveLength(1);
    expect(prepared.resource.employerContributions).toHaveLength(1);
    expect(prepared.issues.filter((i) => i.kind === "exact_duplicate")).toHaveLength(4);
    expect(source.components).toHaveLength(2);
  });

  it("checks conflicting zero-snapshot formulas, not just nonzero displayed amounts", () => {
    const prepared = prepareContractPayrollResource({ ...base, deductions: [
      { name: "EE PF", amount: 0, formulaMode: "advanced", formulaExpression: "basic*0.12" },
      { name: "Employee EPF", amount: 0, formulaMode: "advanced", formulaExpression: "(basic+da)*0.12" },
    ] });
    expect(prepared.issues.some((i) => i.kind === "possible_duplicate" && i.blocking)).toBe(true);
  });

  it("does not classify NFH by PF/ESIC words in its calculation base", () => {
    const prepared = prepareContractPayrollResource({ ...base, employerContributions: [
      { name: "ER EPF 13% (Basic+DA)", amount: 1950 },
      { name: "NFH 5.76% (Basic+DA+EPF+ESIC+Bonus+Gratuity)", amount: 928.05 },
    ] });
    expect(prepared.issues.filter((i) => i.kind.includes("duplicate"))).toHaveLength(0);
    expect(prepared.resource.employerContributions).toHaveLength(2);
  });

  it("does not silently remove separately saved NFH and Paid Holiday wages", () => {
    const prepared = prepareContractPayrollResource({ ...base, components: [
      ...base.components, { name: "NFH", amount: 518.7 }, { name: "Paid Holiday 1% (Basic+DA)", amount: 86.45 },
    ] });
    expect(prepared.issues.filter((i) => i.kind.includes("duplicate"))).toHaveLength(0);
    expect(prepared.resource.components).toHaveLength(3);
  });

  it("combines 16 unspecified-shift duties and 10 explicit eight-hour duties into one contract row", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["deductions"] = [{ name: "EE PF", amount: 1800, percentage: 12, capAmount: 15000, formulaMode: "advanced", formulaExpression: "min(basic,15000)*0.12" }];
    src.entries = dates.slice(0, 26).map((entry_date, i) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: i < 16 ? 0 : 8 }));
    const original = JSON.stringify(src.entries);
    const rows = await computePayrollUnitRows(input, src);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.totals.pDays).toBe(26);
    expect(rows[0]?.wages?.totalDeductions).toBe(1800);
    expect(JSON.stringify(src.entries)).toBe(original);
  });

  it("never substitutes an eight-hour rate for explicit unsupported twelve-hour attendance", async () => {
    const src = fixture();
    src.entries = src.entries.map((e) => ({ ...e, shift_hours: 12 }));
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.wages).toBeNull();
    expect(rows[0]?.calculationIssues.some((i) => i.kind === "missing_setting")).toBe(true);
  });

  it("evaluates revised wages, HRA, employee PF and employer ESI on their own dated duties", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    const old = { ...raw, components: [{ name: "Basic", amount: 26000 }, { name: "HRA 10% (Basic)", amount: 2600, formulaMode: "advanced", formulaExpression: "basic*0.1" }], deductions: [{ name: "EE PF 12%", amount: 3120, formulaMode: "advanced", formulaExpression: "basic*0.12" }], employer_contributions: [{ name: "ER ESI", amount: 845, formulaMode: "advanced", formulaExpression: "basic*0.0325" }] };
    const next = { ...raw, components: [{ name: "Basic", amount: 52000 }, { name: "HRA 20% (Basic)", amount: 10400, formulaMode: "advanced", formulaExpression: "basic*0.2" }], deductions: [{ name: "EE PF 10%", amount: 5200, formulaMode: "advanced", formulaExpression: "basic*0.1" }], employer_contributions: [{ name: "ER ESI", amount: 1690, formulaMode: "advanced", formulaExpression: "basic*0.0325" }] };
    src.resources = [next];
    src.rateRevisions = [{ ...old, resource_id: "rate", status: "expired", effective_from: "2026-09-01", effective_to: "2026-09-16" }, { ...next, resource_id: "rate", status: "approved", effective_from: "2026-09-17", effective_to: null }];
    src.entries = [...dates.slice(0, 13), ...dates.slice(16, 29)].map((entry_date) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: 8 }));
    const saved = JSON.stringify(src.rateRevisions);
    const rows = await computePayrollUnitRows(input, src);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.wages?.earnedGross).toBe(45500);
    expect(rows[0]?.wages?.totalDeductions).toBe(4160);
    expect(rows[0]?.wages?.totalEmployerContributions).toBe(1267.5);
    expect(rows[0]?.rateBreakdown.map((s) => s.totals.pDays)).toEqual([13, 13]);
    expect(rows[0]?.calculationIssues.some((i) => i.blocking)).toBe(false);
    expect(JSON.stringify(src.rateRevisions)).toBe(saved);
  });

  it("does not charge a fixed monthly deduction twice across a mid-month rate revision", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    const deduction = [{ name: "Professional Tax", amount: 200, calcType: "fixed", deductionCalcType: "fixed_amount" }];
    raw["deductions"] = deduction;
    src.rateRevisions = [{ ...raw, resource_id: "rate", status: "expired", effective_from: "2026-09-01", effective_to: "2026-09-16" }, { ...raw, components: [{ name: "Basic", amount: 52000 }], resource_id: "rate", status: "approved", effective_from: "2026-09-17", effective_to: null }];
    src.entries = dates.slice(0, 26).map((entry_date) => ({ candidate_id: "person", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: 8 }));
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.wages?.totalDeductions).toBe(200);
  });

  it("charges an identical fixed monthly employer item once across genuine role lines", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["employer_contributions"] = [{ name: "ER LWF", amount: 12.5, calcType: "fixed", fixedCalcMethod: "flat", deductionCalcType: "fixed_amount" }];
    src.resources.push({ ...raw, id: "other-rate", designation_id: "supervisor" });
    src.designations.set("supervisor", "Supervisor");
    src.entries.push(...dates.slice(13, 26).map((entry_date) => ({ candidate_id: "person", designation_id: "supervisor", entry_date, code: "P", ot_hours: 0, shift_hours: 8 })));
    const rows = await computePayrollUnitRows(input, src);
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, r) => sum + (r.wages?.totalEmployerContributions ?? 0), 0)).toBe(12.5);
    expect(rows.some((r) => r.calculationIssues.some((i) => i.kind === "exact_duplicate"))).toBe(true);
  });

  it("preserves a fixed ₹200 monthly tax when duties fall only in the first rate window", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["deductions"] = [{ name: "Professional Tax", amount: 200, calcType: "fixed", deductionCalcType: "fixed_amount" }];
    src.rateRevisions = [{ ...raw, resource_id: "rate", status: "expired", effective_from: "2026-09-01", effective_to: "2026-09-16" }, { ...raw, resource_id: "rate", status: "approved", effective_from: "2026-09-17", effective_to: null }];
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.wages?.totalDeductions).toBe(200);
  });

  it("does not pay the same rate twice for equivalent resource rows with separate contract quantities", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    src.resources.push({ ...raw, id: "additional-contract-quantity", quantity: 2 });
    const rows = await computePayrollUnitRows(input, src);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.wages?.earnedGross).toBe(14000);
    expect(rows[0]?.calculationIssues.some((i) => i.blocking)).toBe(false);
    expect(src.resources).toHaveLength(2);
  });

  it("flags overlapping same-day duties instead of losing one through shift normalization", async () => {
    const src = fixture();
    const first = src.entries[0];
    if (!first) throw new Error("Missing attendance fixture");
    src.entries.push({ ...first, shift_hours: 0 });
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.wages).toBeNull();
    expect(rows[0]?.calculationIssues.some((i) => i.side === "attendance" && i.blocking)).toBe(true);
  });

  it("pays an Extra Duty row on the same day as a coded duty instead of blocking the site", async () => {
    const src = fixture();
    const first = src.entries[0];
    if (!first) throw new Error("Missing attendance fixture");
    const before = await computePayrollUnitRows(input, fixture());
    src.entries.push({ ...first, code: "", ot_hours: 0.5 });
    const rows = await computePayrollUnitRows(input, src);
    expect(rows[0]?.calculationIssues.some((i) => i.blocking)).toBe(false);
    expect(rows[0]?.wages).not.toBeNull();
    // The coded day keeps its P and its own ED; the extra row adds 0.5 ED.
    expect(rows[0]?.totals.pDays).toBe(before[0]?.totals.pDays);
    expect(rows[0]?.totals.otDays).toBe((before[0]?.totals.otDays ?? 0) + 0.5);
    expect(rows[0]?.wages?.earnedGross ?? 0).toBeGreaterThan(before[0]?.wages?.earnedGross ?? 0);
  });

  it("applies an explicitly fixed monthly PF once across roles without inventing a statutory cap", async () => {
    const src = fixture();
    const raw = src.resources[0];
    if (!raw) throw new Error("Missing fixture");
    raw["deductions"] = [{ name: "EE PF", amount: 1800, calcType: "fixed", fixedCalcMethod: "flat", deductionCalcType: "fixed_amount" }];
    src.resources.push({ ...raw, id: "other-rate", designation_id: "supervisor" });
    src.designations.set("supervisor", "Supervisor");
    src.entries.push(...dates.slice(13, 26).map((entry_date) => ({ candidate_id: "person", designation_id: "supervisor", entry_date, code: "P", ot_hours: 0, shift_hours: 8 })));
    const rows = await computePayrollUnitRows(input, src);
    expect(rows.reduce((sum, r) => sum + (r.wages?.totalDeductions ?? 0), 0)).toBe(1800);
  });
});