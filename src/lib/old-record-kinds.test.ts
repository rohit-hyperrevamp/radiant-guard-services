import { describe, expect, it } from "vitest";
import { nextMonth, oldRecordKinds } from "./pages-archive";

describe("old lists on a page", () => {
  const stock = ["uniform_issue", "purchase_order", "vendor"];
  it("keeps the page's own order", () => expect(oldRecordKinds(stock, () => true).map((k) => k.key)).toEqual(stock));
  it("leaves out lists the person may not see, such as purchase prices", () =>
    expect(oldRecordKinds(stock, (m) => m === "inventory").map((k) => k.key)).toEqual(["uniform_issue", "vendor"]));
  it("knows the month after", () => expect([nextMonth("2024-12"), nextMonth("2024-01")]).toEqual(["2025-01-01", "2024-02-01"]));
  it("offers nothing without access", () => expect(oldRecordKinds(stock, () => false)).toEqual([]));
});
