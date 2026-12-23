import { describe, expect, it, vi } from "vitest";
import { invoiceLineMath } from "./invoice-engine";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { DEFAULT_SPLIT, resolveInvoiceSplit, resolveOrgInvoiceSplit, totalsForPart, type InvoiceSplit } from "./invoice-split";
import { computeAttendanceTotals } from "./payroll-calc";

const split: InvoiceSplit = {
  parts: [{ key: "main", label: "Regular" }, { key: "ed", label: "Extra Duty / reliever" }],
  assign: { regular: "main", ph: "main", ed: "ed", reliever: "ed", extras: "main" },
};

describe("separate regular and Extra Duty invoices", () => {
  it("keeps CLI2989 caretaker's 27 P Days and 1.50 Extra Duty separate", () => {
    const totals = { pDays: 27, phDays: 0, otDays: 1.5, otHours: 1.5, tDays: 28.5 };
    expect(totalsForPart(totals, true, split, "main").tDays).toBe(27);
    expect(totalsForPart(totals, true, split, "ed").tDays).toBe(1.5);
  });

  it("uses a site's saved contract split without changing other company sites", () => {
    expect(resolveInvoiceSplit(split, null).assign.ed).toBe("ed");
    expect(resolveInvoiceSplit(null, null)).toEqual(DEFAULT_SPLIT);
    expect(resolveInvoiceSplit(null, split)).toEqual(split);
  });
  it("does not divide stored Extra Duty days by an eight-hour shift again", () => {
    const totals = computeAttendanceTotals(
      "employee",
      ["2026-09-01"],
      [{ candidate_id: "employee", entry_date: "2026-09-01", code: "P", ot_hours: 4 }],
      [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }],
    );
    expect(totals.pDays).toBe(1);
    expect(totals.otDays).toBe(4);
    expect(totals.tDays).toBe(5);
  });

  it("allocates 26 regular plus 4 Extra Duty as 30 duties without counting either twice", () => {
    const totals = { pDays: 26, phDays: 0, otDays: 4, otHours: 4, tDays: 30 };
    const regular = totalsForPart(totals, true, split, "main");
    const extra = totalsForPart(totals, true, split, "ed");
    expect(regular.tDays).toBe(26);
    expect(extra.tDays).toBe(4);
    expect(regular.tDays + extra.tDays).toBe(30);
  });

  it("allocates a reliever's 4 duties only to the reliever invoice", () => {
    const totals = { pDays: 0, phDays: 0, otDays: 4, otHours: 4, tDays: 4 };
    expect(totalsForPart(totals, false, split, "main").tDays).toBe(0);
    expect(totalsForPart(totals, false, split, "ed").tDays).toBe(4);
  });
});
// Owner 23-Dec (L&T): every OT duty on its own "OT" invoice; reliever lines split by duty too.
describe("separate OT invoice", () => {
  const LT_ORG = { parts: [{ key: "main", label: "Main invoice" }, { key: "part2", label: "OT+Reliever" }], assign: { ed: "part2", ph: "main", extras: "main", regular: "main", reliever: "part2" } };
  it("main + OT parts, reliever regular days stay on main", async () => {
    const { resolveOrgInvoiceSplit } = await import("./invoice-split");
    const contract = { invoice_split: null, invoice_ed_mode: "separate_lines", invoice_ot_invoice_from: "2026-11-21" };
    // Issued months before the date keep their layout (one invoice).
    expect(resolveOrgInvoiceSplit(contract, LT_ORG, "2026-08-21").parts.map((p) => p.key)).toEqual(["main"]);
    expect(resolveOrgInvoiceSplit(contract, LT_ORG).parts.map((p) => p.key)).toEqual(["main"]);
    const split = resolveOrgInvoiceSplit(contract, LT_ORG, "2026-11-21");
    expect(split.parts.map((p) => p.key)).toEqual(["main", "ed"]);
    expect(split.parts[1].label).toBe("OT");
    const rel = { pDays: 6, phDays: 0, otDays: 3, otHours: 3, tDays: 9 };
    const main = totalsForPart(rel, false, split, "main");
    const ot = totalsForPart(rel, false, split, "ed");
    expect([main.pDays, main.otDays, main.tDays]).toEqual([6, 0, 6]);
    expect([ot.pDays, ot.otDays, ot.tDays]).toEqual([0, 3, 3]);
    const reg = totalsForPart({ pDays: 26, phDays: 0, otDays: 4, otHours: 4, tDays: 30 }, true, split, "ed");
    expect(reg.tDays).toBe(4);
    expect(split.assign.extras).toBe("main");
  });
});

describe("no blank OT invoice", () => {
  it("drops the OT part when the period has no OT", async () => {
    const { resolveOrgInvoiceSplit, withoutEmptyOtPart, isSplit } = await import("./invoice-split");
    const split = resolveOrgInvoiceSplit({ invoice_split: null, invoice_ed_mode: "separate_lines", invoice_ot_invoice_from: "2026-11-21" }, null, "2026-11-21");
    expect(isSplit(split)).toBe(true);
    const none = withoutEmptyOtPart(split, false);
    expect(none.parts.map((p) => p.key)).toEqual(["main"]);
    expect(isSplit(none)).toBe(false);
    expect(withoutEmptyOtPart(split, true).parts.map((p) => p.key)).toEqual(["main", "ed"]);
  });
});

// Owner 24-Dec (L&T): the OT rate is the role's own "Custom per-hour rate", for 8h and 12h duties alike.
describe("OT at the role's custom per-hour rate", () => {
  it("bills every OT hour at exactly that rate on the OT invoice", () => {
    const split = resolveOrgInvoiceSplit({ invoice_split: null, invoice_ed_mode: "separate_lines", invoice_ot_invoice_from: "2026-11-21" }, null, "2026-11-21");
    const price = (shiftHours: number, rate: number) => invoiceLineMath({
      designationId: "d", shiftHours, isRegular: true, wages: { baseDays: 26 }, billingDayBase: { method: "fixed", days: 26 },
      totals: { pDays: 0, phDays: 0, otDays: 2, otHours: 2, tDays: 2 },
      resource: { components: [{ name: "Basic", amount: 26000 }], benefits: [], employerContributions: [], deductions: [], roundOffTotals: {}, otBasis: "hourly", otHourlyRate: rate, otHourlyEsic: 0 },
    } as never, { billingMode: "man_days", invoiceSplit: split, periodDates: Array.from({ length: 30 }, (_, i) => `2026-11-${i + 1}`), exactDayRate: true, billingDayBaseByDesignation: new Map([["d", { method: "fixed", days: 26 }]]), shiftHoursByDesignation: new Map() } as never).actual;
    expect(price(12, 150.25)).toBe(3606);
    expect(price(8, 150.25)).toBe(2404);
    // Changing the rate on the contract changes the bill.
    expect(price(12, 160)).toBe(3840);
  });
});
