import { expect, it } from "vitest";
import { buildEsicRows } from "@/lib/compliance-filing";
import { computeInvoiceUnit, invoicePeriodDates, invoiceUnitTaxable } from "@/lib/invoice-engine";
import { DEFAULT_SPLIT } from "@/lib/invoice-split";

/* eslint-disable @typescript-eslint/no-explicit-any */
const bases = [{ id: "26", method: "fixed_days", fixed_days: 26 }, { id: "30", method: "fixed_days", fixed_days: 30 }];
const g: any = { codes: [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }], pdbs: bases, bdbs: bases, designationNames: new Map([["guard", "Security Guard"]]),
  masters: new Map(), publicHolidays: [], phTypeIds: new Set(), ptSlabs: [], pincodeRanges: [], lwfRows: [] };
const rate = (over: any) => ({ resource_id: "r1", status: "approved", effective_to: null, components: [{ name: "Basic", amount: 26000 }], benefits: [], deductions: [], employer_contributions: [],
  payroll_day_base_id: "26", billing_day_base_id: "26", shift_hours: 8, ...over });
const bill = (days: number, cap = false) => {
  const start = "2026-12-01", end = "2026-12-31";
  const r = computeInvoiceUnit({ unitId: "u1", start, end, unitCode: "C", customerName: "X", epfCapEnabled: true, ptState: null, ptPincode: null, unitPh: null, woAsPresent: false, exactDayRate: false,
    primary: [{ id: "g", employee_code: "1", full_name: "G", designation_id: "guard" }], links: [], secondary: [], leavers: [], periodContract: { id: "c1" }, billingMode: "man_days", additions: [], deductions: [],
    entries: invoicePeriodDates(start, end).slice(0, days).map((entry_date) => ({ candidate_id: "g", designation_id: "guard", entry_date, code: "P", ot_hours: 0, shift_hours: 0, is_reliever: false })),
    resources: [{ id: "r1", quantity: 1, designation_id: "guard", ot_basis: "components", invoice_present_cap: cap, ...rate({}) }],
    revisions: [rate({ id: "a", effective_from: "2026-01-01" }), rate({ id: "b", effective_from: "2026-12-16", components: [{ name: "Basic", amount: 30000 }], billing_day_base_id: "30", payroll_day_base_id: "30" })],
  } as any, g);
  return { r, taxable: invoiceUnitTaxable(r, { unitId: "u1", unitCode: "C", customerName: "X", invoiceSplit: DEFAULT_SPLIT, exactDayRate: false } as any, []).taxable };
};

it("each rate of a month divides by its own billing days", () => {
  expect(bill(10).taxable).toBe(10000); // 10 × 26,000 ÷ 26
  expect(bill(20).taxable).toBe(20000); // 15 × 1,000 + 5 × (30,000 ÷ 30)
});
it("the Present limit stays one allowance for the period", () => {
  const p = bill(31, true).r.rows.reduce((s, x) => s + x.totals.pDays, 0);
  expect(p).toBe(30);
});
it("the ESIC file never shows more days than the month", () => {
  const s: any = { candidate_id: "a", payroll_run_id: "r", version: 1, paid_days: 41, ed_days: 11, deductions: [{ name: "ESIC", amount: 150 }], employer_contributions: [{ name: "ESIC", amount: 650 }] };
  expect(buildEsicRows([s], new Map())[0].days).toBe(30);
});
