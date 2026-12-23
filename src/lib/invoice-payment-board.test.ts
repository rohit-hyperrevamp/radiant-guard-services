import { describe, expect, it } from "vitest";
import { summariseInvoicePayments } from "./invoice-payment-board";

const inv = (id: string, total: number, part = "main") => ({ id, invoice_no: `T-${id}`, party_name: "Test client", total_value: total, invoice_date: "2026-12-01", part_key: part });
const link = (id: string) => ({ final_invoice_id: id, unit_id: `u${id}`, period_start: "2026-11-01", period_end: "2026-11-30" });
const pay = (id: string, amount: number, tds = 0) => ({ final_invoice_id: id, amount, tds, closes_invoice: false, received_on: "2026-12-05" });

describe("summariseInvoicePayments", () => {
  it("splits pending, part paid and complete, and leaves reopened invoices out", () => {
    const s = summariseInvoicePayments([inv("1", 1000), inv("2", 1000), inv("3", 1000), inv("4", 1000)], [link("1"), link("2"), link("3")], [pay("2", 400), pay("3", 980, 20)], []);
    expect(s.unpaid.map((r) => r.id)).toEqual(["1"]);
    expect([s.part[0].id, s.partDue]).toEqual(["2", 600]);
    expect([s.paidCount, s.paidAmount, s.unpaidDue]).toEqual([1, 980, 1000]);
  });
  it("asks for the real invoice on main invoices only, until it is attached", () => {
    const s = summariseInvoicePayments([inv("1", 1), inv("2", 1), inv("3", 1, "ed")], [link("1"), link("2"), link("3")], [], [{ unit_id: "u1", period_start: "2026-11-01", period_end: "2026-11-30" }]);
    expect(s.copyMissing.map((r) => r.id)).toEqual(["2"]);
  });
});
