import { describe, expect, it } from "vitest";
import { oldRecordKinds } from "./pages-archive";

describe("old lists on a page", () => {
  const stock = ["uniform_issue", "purchase_order", "vendor"];
  it("keeps the page's own order", () => expect(oldRecordKinds(stock, () => true).map((k) => k.key)).toEqual(stock));
  it("leaves out lists the person may not see, such as purchase prices", () =>
    expect(oldRecordKinds(stock, (m) => m === "inventory").map((k) => k.key)).toEqual(["uniform_issue", "vendor"]));
  it("offers nothing without access", () => expect(oldRecordKinds(stock, () => false)).toEqual([]));
});
