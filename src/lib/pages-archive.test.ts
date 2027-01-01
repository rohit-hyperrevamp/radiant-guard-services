import { describe, expect, it } from "vitest";
import { archiveSearch, monthName, recordLines, RECORD_KINDS } from "./pages-archive";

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
