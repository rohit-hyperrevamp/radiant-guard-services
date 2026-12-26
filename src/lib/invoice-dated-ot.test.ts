import { describe, expect, it } from "vitest";
import { computeInvoiceUnit, invoiceUnitTaxable, type InvoiceGlobals, type InvoiceUnitData } from "./invoice-engine";
import { DEFAULT_SPLIT } from "./invoice-split";

// Extra Duty settings can be dated with the rate: an invoice period with two rate windows bills each
// window's OT at that window's own settings, exactly as payroll pays it.
const globals: InvoiceGlobals = {
  codes: [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }],
  pdbs: [{ id: "d26", method: "fixed_days", fixed_days: 26 }], bdbs: [{ id: "d26", method: "fixed_days", fixed_days: 26 }],
  designationNames: new Map([["guard", "Security Guard"]]), masters: new Map(), publicHolidays: [], phTypeIds: new Set(), ptSlabs: [], pincodeRanges: [], lwfRows: [],
};
const days = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
const comps = [{ name: "Basic", amount: 26000 }];
const NO_OT = { ot_basis: null, ot_multiplier: null, ot_formula: null, ot_hourly_rate: null, ot_hourly_esic: null, ot_esi: null };
const hourly = (rate: number) => ({ ot_basis: "hourly", ot_multiplier: 1, ot_formula: null, ot_hourly_rate: rate, ot_hourly_esic: 0, ot_esi: null });
const card = { components: comps, benefits: [], deductions: [], employer_contributions: [], payroll_day_base_id: "d26", billing_day_base_id: "d26", shift_hours: 8 };

function bill(role: Record<string, unknown>, revisions: Record<string, unknown>[] | null) {
  const data = {
    unitId: "u1", start: days[0]!, end: days[29]!, unitCode: "CLI1", customerName: "Client", epfCapEnabled: true, ptState: null, ptPincode: null, unitPh: null, woAsPresent: false, exactDayRate: false,
    primary: [{ id: "g1", employee_code: "1", full_name: "Guard", designation_id: "guard" }], links: [], secondary: [], leavers: [],
    // 20 duties; one OT duty (8 h) on the 5th and one on the 20th.
    entries: days.slice(0, 20).map((d) => ({ candidate_id: "g1", designation_id: "guard", entry_date: d, code: "P", ot_hours: d.endsWith("-05") || d.endsWith("-20") ? 1 : 0, shift_hours: 8, is_reliever: false })),
    periodContract: { id: "c1", billing_type_id: null }, billingMode: "man_days",
    resources: [{ id: "r1", designation_id: "guard", quantity: 1, ...card, ...role }], revisions, additions: [], deductions: [],
  } as unknown as InvoiceUnitData;
  return invoiceUnitTaxable(computeInvoiceUnit(data, globals), { unitId: "u1", unitCode: "CLI1", customerName: "Client", invoiceSplit: DEFAULT_SPLIT, exactDayRate: false }, []).taxable;
}
const rev = (id: string, from: string | null, to: string | null, ot: Record<string, unknown>) => ({ id, resource_id: "r1", status: to ? "expired" : "approved", effective_from: from, effective_to: to, ...card, ...ot });

describe("OT settings changed in the middle of an invoice period", () => {
  it("each window's OT is billed at its own rate: 8 h × ₹100, then 8 h × ₹150", () => {
    expect(bill(hourly(150), [rev("old", null, "2026-09-15", hourly(100)), rev("new", "2026-09-16", null, hourly(150))])).toBe(20000 + 800 + 1200);
  });
  it("a window without its own OT settings uses the role's, as payroll does", () => {
    expect(bill(hourly(100), [rev("old", null, "2026-09-15", NO_OT), rev("new", "2026-09-16", null, hourly(150))])).toBe(20000 + 800 + 1200);
  });
  it("ordinary cases are unchanged: no revision, one rate window, a rate change without an OT change", () => {
    expect(bill(hourly(150), null)).toBe(20000 + 2400);
    expect(bill(hourly(150), [rev("one", "2026-01-01", null, hourly(100))])).toBe(20000 + 1600);
    expect(bill(hourly(150), [rev("old", null, "2026-09-15", NO_OT), rev("new", "2026-09-16", null, NO_OT)])).toBe(20000 + 2400);
    expect(bill({ ...NO_OT, ot_basis: "components" }, [rev("old", null, "2026-09-15", NO_OT), rev("new", "2026-09-16", null, NO_OT)])).toBe(22000);
  });
});
