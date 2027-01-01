import { describe, expect, it } from "vitest";
import { computePayrollUnitRows as computeRows, type PayrollUnitSource } from "./payroll-engine";
import { withSalaryCopyOfBilling } from "./salary-structure";

// One person, two roles at one site in one month: the monthly PF / ESIC limits belong to the person.
const dates = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
type Line = Record<string, unknown>;
type Role = { basic: number; days: number; deductions?: Line[]; employer?: Line[] };
const f = (name: string, formulaExpression: string, more: Line = {}): Line => ({ name, amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression, ...more });
const input = { unitId: "site", start: dates[0]!, end: dates[29]!, periodDates: dates, ptState: null, ptPincode: null, epfCapEnabled: true, esiRoundUp: false, woAsPresent: false, unitPh: null, phConfig: null, ptSlabs: [], pincodeRanges: [], lwfRows: [] };

async function pay(roles: Role[]) {
  let day = 0;
  const src = {
    primary: [{ id: "p", employee_code: "T1", full_name: "Test Person", designation_id: "role0" }],
    secondary: [], linkIds: [], attendedIds: [], people: new Map(), designations: new Map(roles.map((_, i) => [`role${i}`, `Role ${i}`])),
    entries: roles.flatMap((r, i) => Array.from({ length: r.days }, () => ({ candidate_id: "p", designation_id: `role${i}`, entry_date: dates[day++]!, code: "P", ot_hours: 0, shift_hours: 8 }))),
    codes: [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }],
    periodContract: { id: "c", is_internal: false },
    resources: roles.map((r, i) => withSalaryCopyOfBilling({ id: `r${i}`, designation_id: `role${i}`, shift_hours: 8, components: [{ name: "Basic", amount: r.basic }], benefits: [], deductions: r.deductions ?? [], employer_contributions: r.employer ?? [], payroll_day_base_id: "d26", ot_basis: "components", ot_multiplier: 1 })),
    additions: [], deductions: [], priorAttendance: async () => [], addTypes: [], pdbs: [{ id: "d26", method: "fixed_days", fixed_days: 26 }],
    hydrate: (x: unknown) => x, postingShifts: [], employeeWages: [], otherSitePt: new Map(), ptAllocated: new Map(), lwfSites: new Map(),
  } as unknown as PayrollUnitSource;
  const rows = await computeRows(input, src);
  const sum = (side: "deductions" | "employerContributions", re: RegExp) =>
    Math.round(rows.reduce((n, r) => n + (r.wages?.[side] ?? []).filter((l) => re.test(l.name)).reduce((s, l) => s + l.amount, 0), 0) * 100) / 100;
  return { rows, sum, gross: rows.reduce((n, r) => n + (r.wages?.earnedGross ?? 0), 0), net: rows.reduce((n, r) => n + (r.wages?.netPay ?? 0), 0) };
}

describe("two roles at one site share the month's PF limit", () => {
  const ee = f("EE PF 12%", "min(basic, 15000) * 0.12");
  const er = f("ER PF 13%", "min(basic, 15000) * 0.13");
  it("limit written only inside the formula", async () => {
    // 13 days of ₹26,000 = 13,000 and 13 days of ₹24,000 = 12,000 → month 25,000.
    const r = await pay([{ basic: 26000, days: 13, deductions: [ee], employer: [er] }, { basic: 24000, days: 13, deductions: [ee], employer: [er] }]);
    expect(r.gross).toBe(25000);
    expect(r.sum("deductions", /PF/)).toBe(1800);
    expect(r.sum("employerContributions", /PF/)).toBe(1950);
    expect(r.net).toBe(23200);
  });
  it("different percentages share the same wage limit, and nothing blocks the payroll", async () => {
    // Role 0 uses 13,000 of the 15,000; role 1 (10%) may only charge on the last 2,000.
    const r = await pay([{ basic: 26000, days: 13, deductions: [ee] }, { basic: 24000, days: 13, deductions: [f("EE PF 10%", "min(basic, 15000) * 0.10")] }]);
    expect(r.rows.flatMap((x) => x.calculationIssues.filter((i) => i.blocking))).toEqual([]);
    expect(r.sum("deductions", /PF/)).toBe(1760);
  });
  it("a limit saved on one role and written in the other's formula is one limit", async () => {
    const saved = f("EE PF 12%", "min(basic, 15000) * 0.12", { capAmount: 15000, percentage: 12 });
    expect((await pay([{ basic: 26000, days: 13, deductions: [saved] }, { basic: 24000, days: 13, deductions: [ee] }])).sum("deductions", /PF/)).toBe(1800);
    expect((await pay([{ basic: 26000, days: 13, deductions: [ee] }, { basic: 24000, days: 13, deductions: [saved] }])).sum("deductions", /PF/)).toBe(1800);
  });
  it("under the limit, one role, an unlimited PF line and a limit in capAmount are exactly as before", async () => {
    expect((await pay([{ basic: 13000, days: 13, deductions: [ee] }, { basic: 12000, days: 13, deductions: [ee] }])).sum("deductions", /PF/)).toBe(1500);
    expect((await pay([{ basic: 26000, days: 26, deductions: [ee] }])).sum("deductions", /PF/)).toBe(1800);
    const open = f("EE PF no limit", "basic * 0.12");
    expect((await pay([{ basic: 26000, days: 13, deductions: [open] }, { basic: 24000, days: 13, deductions: [open] }])).sum("deductions", /PF/)).toBe(3000);
    const saved = f("EE PF 12%", "min(basic, 15000) * 0.12", { capAmount: 15000, percentage: 12 });
    expect((await pay([{ basic: 26000, days: 13, deductions: [saved] }, { basic: 24000, days: 13, deductions: [saved] }])).sum("deductions", /PF/)).toBe(1800);
  });
});

describe("two roles at one site share the month's ESIC limit", () => {
  const two = (d: Line, e: Line, a = 26000, b = 24000) => pay([{ basic: a, days: 13, deductions: [d], employer: [e] }, { basic: b, days: 13, deductions: [d], employer: [e] }]);
  it("limit written only inside the formula: 13,000 + 12,000 = 25,000 is above 21,000", async () => {
    const r = await two(f("EE ESIC", "if(gross > 21000, 0, gross * 0.0075)"), f("ER ESIC", "if(gross <= 21000, gross * 0.0325, 0)"));
    expect(r.sum("deductions", /ESIC/)).toBe(0);
    expect(r.sum("employerContributions", /ESIC/)).toBe(0);
    expect(r.net).toBe(25000);
  });
  it("limit saved on the line", async () => {
    const r = await two(f("EE ESIC", "gross * 0.0075", { capAmount: 21000 }), f("ER ESIC", "gross * 0.0325", { capAmount: 21000 }));
    expect(r.sum("deductions", /ESIC/)).toBe(0);
    expect(r.sum("employerContributions", /ESIC/)).toBe(0);
  });
  it("a formula that stops growing at 21,000 is charged on 21,000 once", async () => {
    const r = await two(f("EE ESIC", "min(gross, 21000) * 0.0075"), f("ER ESIC", "min(gross, 21000) * 0.0325"));
    expect(r.sum("deductions", /ESIC/)).toBe(157.5);
    expect(r.sum("employerContributions", /ESIC/)).toBe(682.5);
  });
  it("month at or under 21,000, no saved limit, and a limit tested on the pay rate are as before", async () => {
    const cond = f("EE ESIC", "if(gross > 21000, 0, gross * 0.0075)"), er = f("ER ESIC", "gross * 0.0325", { capAmount: 21000 });
    expect((await two(cond, er, 20000, 22000)).sum("deductions", /ESIC/)).toBe(157.5);
    expect((await two(cond, er, 20000, 22000)).sum("employerContributions", /ESIC/)).toBe(682.5);
    expect((await two(f("EE ESIC", "gross * 0.0075"), f("ER ESIC", "gross * 0.0325"))).sum("deductions", /ESIC/)).toBe(187.5);
    const rate = { capAmount: 21000, esiLimitOn: ["basic"], esiLimitBasis: "payrate" };
    expect((await two(f("EE ESIC", "gross * 0.0075", rate), f("ER ESIC", "gross * 0.0325", rate), 20000, 24000)).sum("deductions", /ESIC/)).toBe(75);
  });
});
