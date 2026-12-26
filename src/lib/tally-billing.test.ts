import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { buildTallyVoucherRows, tallyBillingSheet, TALLY_BILLING_HEADERS } from "./tally-billing";
import { taxSplit, finalInvoiceGrandTotal } from "./gst-tax";

const base = {
  companyState: "Tamil Nadu",
  periodStart: "2026-10-01",
  periodEnd: "2026-10-31",
  serviceTypeName: "Security Guard",
  gstOption: "csgst",
};

describe("Tally voucher matches the invoice (review I2)", () => {
  it("uses CGST+SGST when the site state differs only in spacing/case, like the invoice page", () => {
    const [row] = buildTallyVoucherRows({ ...base, unit: { billing_state: "TamilNadu" }, lines: [{ qty: 1, rate: 10000, amount: 10000, monthly: 26000 }] });
    expect(row["CGST Rate"]).toBe(9);
    expect(row["SGST Rate"]).toBe(9);
    expect(row["IGST Rate"]).toBe(0);
  });

  it("decides GST type from the site's own billing_state, not the customer fallback", () => {
    const [row] = buildTallyVoucherRows({
      ...base,
      unit: { billing_state: null, customer: { billing_state: "Tamil Nadu" } },
      lines: [{ qty: 1, rate: 10000, amount: 10000, monthly: 26000 }],
    });
    // Invoice page: unit billing_state blank -> not intra-state -> IGST.
    expect(row["IGST Rate"]).toBe(18);
  });

  it("honours the invoice's own intra-state decision when given", () => {
    const [row] = buildTallyVoucherRows({ ...base, unit: { billing_state: "Kerala" }, intraState: true, lines: [{ qty: 1, rate: 100, amount: 100, monthly: 100 }] });
    expect(row["CGST Rate"]).toBe(9);
  });

  it("adds configured extra charges and a round-off so the voucher total equals the printed grand total", () => {
    const lines = [
      { qty: 26, rate: 384.62, amount: 10000.12, monthly: 10000 },
      { qty: 3.5, rate: 384.62, amount: 1346.17, monthly: 10000 },
    ];
    const extras = [{ description: "Technical Allowance", amount: 500.25 }];
    const taxable = 10000.12 + 1346.17 + 500.25;
    const tax = taxSplit(taxable, false, "igst").total;
    const printed = finalInvoiceGrandTotal(taxable, tax, true);
    const rows = buildTallyVoucherRows({ ...base, unit: { billing_state: "Kerala" }, lines, extraCharges: extras, grandTotal: printed });
    expect(rows).toHaveLength(3);
    expect(rows[2]["Item Name"]).toBe("Technical Allowance");
    expect(rows[2]["Amt"]).toBe(500.25);
    const total = Math.round(rows.reduce((s, r) => s + Number(r["Total"]), 0) * 100) / 100;
    expect(total).toBe(printed);
    expect(rows[2]["Additional Ledger"]).toBe("Round Off");
  });

  it("leaves rows unchanged when no grand total is requested", () => {
    const [row] = buildTallyVoucherRows({ ...base, unit: { billing_state: "Kerala" }, lines: [{ qty: 1, rate: 100.33, amount: 100.33, monthly: 100 }] });
    expect(row["Additional Ledger"]).toBe("");
    expect(row["Total"]).toBe(118.39);
  });
});

describe("Tally file in the accounts team's layout", () => {
  const role = { branch: "Sample Town GL", designation: "Security Guard", shiftHours: 12, headCount: 1, kind: "P Days", unitLabel: "Duty", monthly: 26000 };
  const voucher = (over: object = {}) => buildTallyVoucherRows({
    unit: { billing_state: "Gujarat", billing_pincode: "360001" }, companyState: "Gujarat", periodStart: "2026-11-21", periodEnd: "2026-12-20", serviceTypeName: "Security Guard",
    narrationPrefix: "Regular", voucherNo: "X1", voucherDate: "2026-12-23", lines: [{ ...role, qty: 20, rate: 1000, amount: 20000 }, { ...role, qty: 6, rate: 1000, amount: 6000 }], ...over,
  });
  it("prints one row per branch and role with the accounts team's names", () => {
    const rows = voucher();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      "Item Name": "Sample Town GL_ Security Guard (12 Hours Duty, Head Count-01)", "Qty ": 26, "Amt": 26000, "Date": "2026-12-23",
      "Sales Ledger": "Sale Security Charges Guj SGST/CGST 18%", "HSN Description": "Security Services", "CGST Ledger": "GUJARAT CGST @ 9%", "SGST Ledger": "GUJARAT SGST @ 9%",
      "Narration": "Regular 21 Nov 2026 To 20 Dec 2026 Invoice",
    });
  });
  it("uses the Integrated GST ledger, names OT and keeps two rates apart", () => {
    const rows = voucher({ intraState: false, ot: true, lines: [{ ...role, qty: 1, rate: 1000, amount: 1000 }, { ...role, qty: 1, rate: 1100, amount: 1100 }] });
    expect(rows.map((r) => r["Amt"])).toEqual([1000, 1100]);
    expect(rows[0]).toMatchObject({ "IGST Ledger": "Integrated GST @ 18%", "CGST Ledger": "", "Item Name": "Sample Town GL_ Security Guard OT (12 Hours Duty)" });
  });
  it("writes real dates, working formulas with the invoice's amounts, and a blank line between vouchers", () => {
    const rows = voucher();
    const ws = tallyBillingSheet([...rows, {}, ...rows]) as Record<string, { v: unknown; f?: string; z?: string; s: { fill?: unknown } }>;
    expect(ws["!ref"]).toBe("A1:BE4");
    expect(TALLY_BILLING_HEADERS).toHaveLength(57);
    expect([ws.AA1.v, ws.AK1.v, ws.C2.z]).toEqual(["Unit", "Order No", "dd/mm/yyyy"]);
    expect([ws.AR2.v, ws.AR2.f]).toEqual([26000, "ROUND(AQ2*AO2,2)"]);
    expect([ws.BC2.v, ws.BC2.f]).toEqual([30680, "AR2+AV2+AX2"]);
    expect([ws.A3.v, ws.L3.s.fill, ws.R4.v]).toEqual(["", undefined, 360001]);
  });
  it("keeps the invoice amount as a plain number when rate x quantity would not give it", () => {
    const ws = tallyBillingSheet(voucher({ lines: [{ ...role, qty: 3, rate: 333.33, amount: 1000 }] })) as Record<string, { v: unknown; f?: string }>;
    expect([ws.AR2.v, ws.AR2.f]).toEqual([1000, undefined]);
  });
});
