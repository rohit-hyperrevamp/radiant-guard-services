import { describe, expect, it } from "vitest";
import { overpaidBy } from "./invoice-payments";

describe("overpaidBy", () => {
  it("warns only above the due amount and the rupee of slack", () => {
    expect(overpaidBy(400, 5000, 0)).toBe(4600);
    expect(overpaidBy(1000, 900, 150)).toBe(50);
    expect(overpaidBy(1000, 1000.9, 0)).toBe(0);
    expect(overpaidBy(1000, 400, 0)).toBe(0);
  });
});
