import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { expenseReport, monthRange, reportMonths, type ExpenseEntry } from "./expense-report";

const e = (department: "Office" | "Transport", category: string, amount: number, extra: Partial<ExpenseEntry> = {}): ExpenseEntry =>
  ({ id: `${category}${amount}`, department, category, date: "2026-12-31", what: "", by: "", amount, waiting: false, proofs: [], ...extra });

describe("expense month report", () => {
  const rows = [e("Office", "Pantry", 0.1), e("Office", "Pantry", 0.2), e("Office", "Other", 5), e("Transport", "Fuel", 1000.55, { waiting: true, proofs: [{ label: "Bill", value: "x" }] }), e("Transport", "Other", 7.05)];
  it("adds in paise, and both splits equal the total", () => {
    const r = expenseReport(rows);
    expect(r.total).toBe(1012.9);
    for (const split of [r.departments, r.categories]) expect(Math.round(split.reduce((s, x) => s + x.amount * 100, 0))).toBe(101290);
    expect(r.categories.find((c) => c.label === "Pantry")).toMatchObject({ amount: 0.3, count: 2 });
    expect(r).toMatchObject({ waiting: 1000.55, noProof: 4, count: 5 });
  });
  it("keeps 'Other' of the two departments apart", () => expect(expenseReport(rows).categories.filter((c) => c.label === "Other")).toHaveLength(2));
  it("months", () => {
    expect(monthRange("2028-02")).toEqual(["2028-02-01", "2028-02-29"]);
    expect(monthRange("2026-12")).toEqual(["2026-12-01", "2026-12-31"]);
    expect(reportMonths("2027-01-05").slice(0, 3)).toEqual(["2027-01", "2026-12", "2026-11"]);
  });
});
