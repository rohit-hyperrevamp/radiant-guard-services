import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/components/FileViewer", () => ({ openFileInViewer: () => true }));
import { byLabel, daysOpen, expenseRange, expenseTotals, itemsText, orderEmail, type OfficeExpense } from "./office-expenses";

const row = (p: Partial<OfficeExpense>) => ({ status: "closed", category: "stationery", in_range: true, amount: 0, sent_at: null, ...p }) as OfficeExpense;

describe("office expenses", () => {
  it("counts money once the bill is attached, by type, exact to the paisa", () => {
    const t = expenseTotals([
      row({ amount: 100.1 }), row({ amount: 200.2 }), row({ category: "pantry", amount: 50.55 }),
      row({ status: "ordered", amount: null }), row({ status: "cancelled", amount: 999 }), row({ amount: 70, in_range: false }),
    ]);
    expect(t).toEqual({ total: 350.85, count: 3, pending: 1, byCategory: { stationery: 300.3, pantry: 50.55 } });
  });
  it("days waiting use India dates and stop once closed", () => {
    // 28 Dec 11 pm UTC is already 29 Dec in India.
    expect(daysOpen(row({ status: "ordered", sent_at: "2026-12-28T23:00:00Z" }), "2026-12-31")).toBe(2);
    expect(daysOpen(row({ status: "closed", sent_at: "2026-12-01T00:00:00Z" }), "2026-12-31")).toBe(0);
  });
  it("periods", () => {
    expect(expenseRange("today", "2027-01-05", "", "")).toEqual(["2027-01-05", "2027-01-05"]);
    expect(expenseRange("last_month", "2027-01-05", "", "")).toEqual(["2026-12-01", "2026-12-31"]);
    expect(expenseRange("fy", "2027-01-05", "", "")).toEqual(["2026-04-01", null]);
    expect(expenseRange("custom", "2027-01-05", "2026-12-10", "")).toEqual(["2026-12-10", null]);
  });
  it("the standard email lists every item and asks for the tax invoice", () => {
    const m = orderEmail({ order_no: "OE-0007", category: "stationery", vendor_name: "Test Papers", items: [{ name: "Pen", qty: 1, unit: "box" }, { name: "Register", qty: 2, unit: "pcs" }], note: "", by_name: "Test Person", by_department: "Recruitment" });
    expect(m.subject).toContain("OE-0007");
    expect(m.body).toContain("1. Pen: 1 box\n2. Register: 2 pcs");
    expect(m.body).toMatch(/tax invoice.*OE-0007/);
    expect(itemsText([{ name: "Pen", qty: 1, unit: "box" }])).toBe("1 box Pen");
    expect(byLabel({ by_name: "Test Person", by_department: "Recruitment" })).toBe("Test · Recruitment");
  });
});
