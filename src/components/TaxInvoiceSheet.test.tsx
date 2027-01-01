import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TaxInvoiceScreen } from "./TaxInvoiceScreen";
import { TaxInvoicePage, tidyAddress, type TaxInvoiceData } from "./TaxInvoiceSheet";

const data = (extra: Partial<TaxInvoiceData> = {}): TaxInvoiceData => ({
  invoiceNumber: "MH-DEC26-27-0001", invoiceDate: "31-Dec-26", periodLabel: "01-12-2026 To 31-12-2026",
  company: {
    name: "Sample Guard Pvt. Ltd.", registeredAddress: "R", corporateAddress: "C", gstin: "G", stateName: "Maharashtra", stateCode: "27", cin: "", pan: "P", email: "", phone: "",
    bankName: "B", bankAccountNo: "1", bankBranch: "K", bankIfsc: "I", supplierType: "", msmeUdyamNo: "", pfNumber: "", esicNumber: "", declaration: "D", note: "",
  },
  party: { name: "Sample client", addressLines: ["A"], gstin: "", stateName: "Maharashtra", stateCode: "27" },
  lines: [
    { id: "1", description: "Security Supervisor @ Rs. 25983.14 for 26 Days", hsnSac: "998525", quantityLabel: "26.00 Duty", rate: 999.35, per: "Duty", amount: 25983.1 },
    { id: "2", description: "Security Guard @ Rs. 23782.84 for 26 Days", hsnSac: "998525", quantityLabel: "222.00 Duty", rate: 914.72, per: "Duty", amount: 203067.84 },
  ],
  totalQuantityLabel: "248.00 Duty", taxableValue: 229050.94, cgstRate: 9, sgstRate: 9, cgst: 20614.58, sgst: 20614.58, igstRate: 0, igst: 0,
  roundingOff: -0.1, grandTotal: 270280, ...extra,
});
const text = (d: TaxInvoiceData) => renderToStaticMarkup(<TaxInvoicePage data={d} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("printed tax invoice", () => {
  it("follows the accounts team's order and wording", () => {
    const t = text(data());
    const order = ["Invoice No.", "Ref. No.", "31-Dec-26", "Sample Guard Private Limited", "Tax Invoice", "Party :", "Description of Goods", "2,29,050.94", "Maharashtra CGST", "Maharashtra SGST", "Rounding Off", "(-)0.10", "248.00 Duty", "₹ 2,70,280.00", "Amount Chargeable (in words)", "Two Lakh Seventy Thousand Two Hundred Eighty Only", "SGST/UTGST", "Tax Amount (in words)", "Remarks:", "Declaration", "Bank Details", "Authorised Signatory", "Computer Generated Invoice"];
    let at = -1;
    for (const w of order) { const i = t.indexOf(w, at + 1); expect(i, w).toBeGreaterThan(at); at = i; }
  });
  it("names the tax after the GST rule: IGST alone, or nothing when GST is off", () => {
    expect(text(data({ cgst: 0, sgst: 0, igst: 41229.17, igstRate: 18 }))).toMatch(/Integrated GST @ 18%/);
    const none = text(data({ gstEnabled: false, cgst: 0, sgst: 0 }));
    expect(none).not.toMatch(/GST @|Maharashtra CGST|Tax Amount|Tax Invoice/);
  });
  it("prints each part of the address once", () => {
    expect(tidyAddress(["Gate 1", "MIDC, , Taluka Shirur, Dist Pune 412209", "Pune, Pune, 412209"])).toEqual(["Gate 1", "MIDC, Taluka Shirur, Dist Pune 412209"]);
    expect(tidyAddress(["Plot 9", "", "Roha, Raigad, 402109"])).toEqual(["Plot 9", "Roha, Raigad, 402109"]);
  });
  it("keeps the earlier layout on the invoice page; the document stays behind View and PDF", () => {
    const d = data({ screen: { invoiceDate: "31 Dec 2026" } });
    const html = renderToStaticMarkup(<TaxInvoiceScreen data={d} />);
    const [page, doc] = html.split('<div hidden="">');
    expect(page).toMatch(/Description of Services/);
    expect(page).toMatch(/CGST @ 9%/);
    expect(page).toMatch(/31 Dec 2026/);
    expect(page).toMatch(/View invoice/);
    expect(page).not.toMatch(/Description of Goods|Ref\. No\./);
    expect(doc).toMatch(/Description of Goods/);
    expect(doc).toMatch(/31-Dec-26/);
    for (const part of [page, doc]) expect(part).toMatch(/2,70,280\.00/);
  });
});
