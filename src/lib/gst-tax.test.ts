import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { ALWAYS_IGST, finalInvoiceTax, sharedGstOption, taxSplit } from "./gst-tax";
import { resolveGstBillingBranch } from "./gst-billing";
import { misBillingLine, misExtraChargeRow } from "./mis-billing";
import { buildTallyVoucherRows } from "./tally-billing";
import { periodGstOption } from "./contract-gst";

describe("contract GST opt-out", () => {
  it("excludes GST from taxable services and extra charges for either state split", () => {
    for (const intraState of [true, false]) {
      expect(taxSplit(10500, intraState, "none")).toEqual({ cgst: 0, sgst: 0, igst: 0, total: 0 });
    }
  });
  it("preserves GST for enabled and legacy contracts", () => {
    expect(taxSplit(10000, true, "csgst")).toEqual({ cgst: 900, sgst: 900, igst: 0, total: 1800 });
    expect(taxSplit(10000, false)).toEqual({ cgst: 0, sgst: 0, igst: 1800, total: 1800 });
  });
  it("issues a GST-disabled invoice with zero tax and excludes disabled sites from mixed totals", () => {
    expect(finalInvoiceTax([{ taxableValue: 10000, gstOption: "none" }], true)).toBe(0);
    expect(finalInvoiceTax([{ taxableValue: 10000, gstOption: "none" }, { taxableValue: 10000, gstOption: "csgst" }], true)).toBe(1800);
  });
  it("exports MIS without tax or an inflated grand total", () => {
    const line = misBillingLine({ perDay: 1000, billedDays: 10, otDays: 0, total: 10000, intraState: true, gstOption: "none" });
    expect(line.gstTotal).toBe(0);
    expect(line.grandTotal).toBe(10000);
  });
  it("exports Tally without tax rates or tax ledgers", () => {
    const [row] = buildTallyVoucherRows({ unit: { billing_state: "Maharashtra" }, companyState: "Maharashtra", periodStart: "2026-09-01", periodEnd: "2026-09-30", serviceTypeName: "Security Guard", gstOption: "none", lines: [{ qty: 10, rate: 1000, amount: 10000, monthly: 26000 }] });
    expect(row["Total"]).toBe(10000);
    for (const tax of ["CGST", "SGST", "IGST"]) {
      expect(row[`${tax} Rate`]).toBe(0);
      expect(row[`${tax} Ledger`]).toBe("");
    }
  });
  it("uses the historical period contract instead of a newer enabled contract", () => {
    expect(periodGstOption([
      { unit_id: "site", start_date: "2026-10-01", end_date: null, status: "active", gst_option: "csgst" },
      { unit_id: "site", start_date: "2026-04-01", end_date: "2026-09-30", status: "expired", gst_option: "none" },
    ], { unitId: "site", periodStart: "2026-09-01", periodEnd: "2026-09-30" })).toBe("none");
  });
});
import { finalInvoiceGrandTotal, invoiceDateLabel, invoiceCompanyState, isIntraStateSupply, istDateISO } from "./gst-tax";

describe("final invoice helpers (review I3/I4/I8)", () => {
  it("stores the rupee-rounded grand total that the print shows", () => {
    expect(finalInvoiceGrandTotal(10000.3, 1800.05)).toBe(11800);
    expect(finalInvoiceGrandTotal(10000.45, 1800.08)).toBe(11801);
  });
  it("rounds only the payable total, up or down, like the accounts team's invoices", () => {
    expect(finalInvoiceGrandTotal(229050.94, 41229.16)).toBe(270280);
    expect(finalInvoiceGrandTotal(257485.53, 46347.4)).toBe(303833);
  });
  it("prints the date the way the invoice does", () => {
    expect(invoiceDateLabel("2026-12-31")).toBe("31-Dec-26");
  });
  it("uses org_settings.company_state when no GST branch matches, not a hardcoded Maharashtra", () => {
    expect(invoiceCompanyState(null, "Karnataka")).toBe("Karnataka");
    expect(isIntraStateSupply("Karnataka", invoiceCompanyState(undefined, "Karnataka"))).toBe(true);
    expect(isIntraStateSupply("Maharashtra", invoiceCompanyState(undefined, "Karnataka"))).toBe(false);
    expect(invoiceCompanyState("Tamil Nadu", "Karnataka")).toBe("Tamil Nadu");
  });
  it("defaults the invoice date to the IST calendar date", () => {
    // 1 April 00:30 IST = 31 March 19:00 UTC: the new financial year in India.
    expect(istDateISO(new Date("2026-03-31T19:00:00Z"))).toBe("2026-04-01");
    expect(istDateISO(new Date("2026-04-01T18:29:00Z"))).toBe("2026-04-01");
    expect(istDateISO(new Date("2026-04-01T18:30:00Z"))).toBe("2026-04-02");
  });
});

describe("contract set to Always IGST", () => {
  const branch = (stateName: string, isDefault = false) => ({ id: stateName, code: stateName, name: stateName, gstin: stateName, registeredAddress: "", corporateAddress: "", stateName, stateCode: "", isDefault });
  const branches = [branch("Maharashtra", true), branch("Telangana"), branch("Goa")];
  it("invoices from the default registration with IGST, same total tax", () => {
    const supplier = resolveGstBillingBranch(branches, "Telangana", null, ALWAYS_IGST);
    expect(supplier?.stateName).toBe("Maharashtra");
    expect(isIntraStateSupply("Telangana", supplier?.stateName, ALWAYS_IGST)).toBe(false);
    expect(taxSplit(10000, true, ALWAYS_IGST)).toEqual({ cgst: 0, sgst: 0, igst: 1800, total: 1800 });
  });
  it("leaves every other contract decided by state, including the old igst value", () => {
    for (const option of ["csgst", "igst", null]) {
      expect(resolveGstBillingBranch(branches, "Telangana", null, option)?.stateName).toBe("Telangana");
      expect(isIntraStateSupply("Telangana", "Telangana", option)).toBe(true);
      expect(taxSplit(10000, true, option).cgst).toBe(900);
    }
  });
  it("applies to a combined invoice only when every site has it", () => {
    expect(sharedGstOption([ALWAYS_IGST, ALWAYS_IGST])).toBe(ALWAYS_IGST);
    expect(sharedGstOption([ALWAYS_IGST, "csgst"])).toBeNull();
    expect(sharedGstOption([])).toBeNull();
  });
  it("goes to Tally as an IGST sale of the default registration", () => {
    const [row] = buildTallyVoucherRows({ unit: { billing_state: "Telangana" }, companyState: "Maharashtra", periodStart: "2026-11-21", periodEnd: "2026-12-20", serviceTypeName: "Security Guard", gstOption: ALWAYS_IGST, lines: [{ qty: 1, rate: 100, amount: 100, monthly: 100 }] } as never);
    expect(row["GST Registration"]).toBe("Maharashtra Registration");
    expect(String(row["Sales Ledger"])).toContain("IGST 18%");
  });
});

it("site MIS carries an extra charge as its own row with the invoice's GST", () => {
  const site = { invoice_no: "T/1", branch_name: "Demo Site", employee_name: "Guard A", working_days: 26, total_billing: 26000 };
  const row = misExtraChargeRow(site, { description: "Arrears", amount: 3101.8 }, { intraState: true });
  expect(row).toMatchObject({ invoice_no: "T/1", branch_name: "Demo Site", employee_name: "Arrears", total_billing: 3101.8, cgst: 279.16, sgst: 279.16, grand_total: 3660.12 });
  expect(row.working_days).toBeUndefined();
  expect(misExtraChargeRow(site, { description: "Arrears", amount: 100 }, { intraState: false, gstOption: "none" }).grand_total).toBe(100);
});
