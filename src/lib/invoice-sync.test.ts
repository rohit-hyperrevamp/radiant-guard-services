import { describe, expect, it } from "vitest";
import { dashboardFinanceRows, FINANCE_CALCULATION_VERSION, invoiceSyncGap, registerMoney, type SavedFinanceRow } from "./finance-totals";
import { unbilledInvoiceRows, type InvoiceRow } from "./invoice-engine";

// CLI2093 Sep-2026: invoice issued at ₹21,839.42 before the Facility Attendant
// rate existed; today's attendance + contract give ₹3,55,364.82.
const periods = new Map([["u", { start: "2026-09-01", end: "2026-09-30" }]]);
const saved = (totals: Partial<NonNullable<SavedFinanceRow["totals"]>>) => [{
  unit_id: "u", period_start: "2026-09-01", period_end: "2026-09-30", generation: 1, calculated_generation: 1,
  calculation_version: FINANCE_CALCULATION_VERSION, computed_at: "2026-12-07",
  totals: { invoice_amount: 0, payroll_cost: 296908.22, employer_cost: 35207.75, internal: false, invoice_parts: [], ...totals },
}] as SavedFinanceRow[];

describe("issued invoice vs today's computation", () => {
  it("margin and registers always use today's amount, never the stale issued one", () => {
    expect(invoiceSyncGap({ invoice_amount: 21839.42, computed_invoice_amount: 355364.82 })).toBe(333525.4);
    const [row] = dashboardFinanceRows(periods, saved({ invoice_amount: 355364.82, computed_invoice_amount: 355364.82, issued_invoice_amount: 21839.42 }), [], new Set());
    expect(row.invoice_amount).toBe(355364.82);
    expect(row.invoice_sync_gap).toBeNull();
    expect(registerMoney("u", row, null)?.invoiceAmount).toBe(355364.82);
    expect(registerMoney("u", row, null)?.invoiceSyncGap).toBeNull();
  });
  it("stays quiet when in sync, within paise, internal, or never computed", () => {
    expect(invoiceSyncGap({ invoice_amount: 1000, computed_invoice_amount: 1000.4 })).toBeNull();
    expect(invoiceSyncGap({ invoice_amount: 1000, computed_invoice_amount: 5000, internal: true })).toBeNull();
    expect(invoiceSyncGap({ invoice_amount: 1000 })).toBeNull();
    const [row] = dashboardFinanceRows(periods, saved({ invoice_amount: 5000 }), [], new Set());
    expect(row.invoice_sync_gap).toBeNull();
  });
  it("lists attendance lines with duties but no contract rate (would bill 0)", () => {
    const rows = [
      { wages: {}, resource: {}, totals: { tDays: 23 } },
      { wages: null, resource: null, totals: { tDays: 370 } },
      { wages: {}, resource: null, totals: { tDays: 0 } },
    ] as unknown as InvoiceRow[];
    expect(unbilledInvoiceRows(rows)).toEqual([rows[1]]);
  });
});

import { payrollBlockedReason } from "./payroll-engine";
describe("why a site has no finance totals", () => {
  it("names the blocking payroll issues once each, without dates or employee codes", () => {
    const text = payrollBlockedReason([
      { component: "Head Guard (27866)", detail: "2026-09-01 to 2026-09-30: No saved contract rate for this attended role and shift." },
      { component: "Head Guard (31002)", detail: "2026-09-01 to 2026-09-30: No saved contract rate for this attended role and shift." },
      { component: "PF", detail: "2026-09-01 to 2026-09-30: Unknown saved formula variables: bonus" },
    ]);
    expect(text).toBe("Payroll blocked — Head Guard: No saved contract rate for this attended role and shift.; PF: Unknown saved formula variables: bonus");
  });
});
