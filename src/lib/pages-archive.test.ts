import { describe, expect, it } from "vitest";
import { contractRoles, archiveSearch, monthName, recordLines, RECORD_KINDS } from "./pages-archive";

describe("old records from Pages", () => {
  it("shows a record as plain lines, without internal numbers", () => {
    const l = recordLines({ id: 5, contract_id: "C12", client: { id: 9, name: "Test site" }, status: { key: "a", label: "Active" }, is_paid: true, created_at: "2024-01-01", products: [{ id: 1, name: "Shirt", quantity: 2 }], empty: null });
    expect(l).toEqual([
      { label: "Contract id", value: "C12" },
      { label: "Client · name", value: "Test site" },
      { label: "Status", value: "Active" },
      { label: "Is paid", value: "Yes" },
      { label: "Products 1", value: "Name Shirt, Quantity 2" },
    ]);
  });
  it("names months, cleans the search, and lists every kind once", () => {
    expect(monthName("2020-10")).toBe("Oct 2020");
    expect(archiveSearch(" a,b (c)% ")).toBe("a b c");
    expect(new Set(RECORD_KINDS.map((k) => k.key)).size).toBe(RECORD_KINDS.length);
  });
});

describe("old contract rates", () => {
  it("shows each role exactly as saved", () => {
    const [r] = contractRoles({ rate: [{ role: "Security Guard", people: 2, grand_total: "15670.50", working_days: "end-month-minus-4", billing_working_days: "end-month", fixed_earning_components: { Basic: 10021, DA: 4134, HRA: "707.75", Bonus: 0 }, fixed_cost_to_company_components: { "EPF Employer Contribution": "1401.00" } }] });
    expect(r).toMatchObject({ role: "Security Guard", people: 2, total: 15670.5, costs: [{ name: "EPF Employer Contribution", amount: 1401 }] });
    expect(r.earnings.map((e) => e.amount)).toEqual([10021, 4134, 707.75]);
    expect(r.facts.map((f) => f.value)).toEqual(["Days of the month minus 4", "Days of the month"]);
  });
  it("a contract without rates shows none", () => { expect(contractRoles({ status: { label: "Active" } })).toEqual([]); expect(contractRoles(null)).toEqual([]); });
});
