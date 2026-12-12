import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => ({ canExplicit: () => false }) }));

import {
  bestVendorPrices, cleanDbError, productName, requestSuggestion, splitEvenly, trancheProgress, transferRejectTarget,
} from "./inventory-api";

describe("splitEvenly", () => {
  it("splits 1000 into 2 equal deliveries", () => expect(splitEvenly(1000, 2)).toEqual([500, 500]));
  it("puts the remainder on the first deliveries and keeps the total", () => {
    const parts = splitEvenly(1000, 3);
    expect(parts).toEqual([334, 333, 333]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
  });
  it("never returns fewer than one part", () => expect(splitEvenly(7, 0)).toEqual([7]));
});

describe("trancheProgress", () => {
  const schedules = [
    { id: "s2", po_line_id: "l1", due_date: "2026-12-20", qty: 200, note: "", sort_order: 2 },
    { id: "s1", po_line_id: "l1", due_date: "2026-12-10", qty: 500, note: "", sort_order: 1 },
    { id: "s3", po_line_id: "l1", due_date: "2026-12-30", qty: 300, note: "", sort_order: 3 },
  ];
  it("fills the earliest planned delivery first", () => {
    const r = trancheProgress(schedules, [{ id: "l1", accepted_qty: 600 }], "2026-12-25");
    expect(r.map((x) => [x.id, x.delivered, x.state])).toEqual([
      ["s1", 500, "done"], ["s2", 100, "part"], ["s3", 0, "due"],
    ]);
  });
  it("marks unfilled past-due deliveries as late", () => {
    const r = trancheProgress(schedules, [{ id: "l1", accepted_qty: 0 }], "2026-12-25");
    expect(r.map((x) => x.state)).toEqual(["late", "late", "due"]);
  });
});

describe("bestVendorPrices", () => {
  const cards = [
    { vendor_id: "delhi", item_id: "shirt", size_value: "", unit_price: 300, tax_percent: 5 },
    { vendor_id: "delhi", item_id: "shirt", size_value: "XL", unit_price: 330, tax_percent: 5 },
    { vendor_id: "mumbai", item_id: "shirt", size_value: "", unit_price: 310, tax_percent: 0 },
    { vendor_id: "mumbai", item_id: "shoe", size_value: "", unit_price: 1, tax_percent: 0 },
  ];
  it("uses the size price over the product-wide price and sorts by landed cost", () => {
    expect(bestVendorPrices(cards, "shirt", "XL").map((v) => [v.vendor_id, v.landed])).toEqual([["mumbai", 310], ["delhi", 346.5]]);
    expect(bestVendorPrices(cards, "shirt", "M").map((v) => v.vendor_id)).toEqual(["mumbai", "delhi"]);
  });
});

describe("requestSuggestion", () => {
  const line = (qty: number, has: number) => ({ item_id: "i", item_name: "Shirt", colour: "", size_value: "M", qty, holder_has: has });
  it("suggests giving when the holder has enough for a guard", () =>
    expect(requestSuggestion({ lines: [line(1, 3)], can_forward: true, requester_type: "guard" })).toBe("give"));
  it("suggests sending stock when an officer asked", () =>
    expect(requestSuggestion({ lines: [line(1, 3)], can_forward: true, requester_type: "field_officer" })).toBe("send"));
  it("suggests forwarding when short", () =>
    expect(requestSuggestion({ lines: [line(2, 1)], can_forward: true, requester_type: "guard" })).toBe("forward"));
  it("suggests a vendor order at HQ when short", () =>
    expect(requestSuggestion({ lines: [line(2, 1)], can_forward: false, requester_type: "guard" })).toBe("order"));
});

describe("small helpers", () => {
  it("routes rejected transfer stock like the database", () => {
    expect(transferRejectTarget("Damaged / torn")).toBe("sender_damaged");
    expect(transferRejectTarget("Missing (not in the parcel)")).toBe("written_off");
    expect(transferRejectTarget("Wrong size")).toBe("sender");
  });
  it("cleans database errors", () => expect(cleanDbError("ERROR:  Not enough stock\nCONTEXT: x")).toBe("Not enough stock"));
  it("adds the colour once", () => {
    expect(productName("Shirt", "Blue")).toBe("Shirt · Blue");
    expect(productName("Blue Shirt", "Blue")).toBe("Blue Shirt");
  });
});
