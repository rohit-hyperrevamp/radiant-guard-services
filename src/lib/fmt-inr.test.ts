import { describe, expect, it } from "vitest";
import { fmtINR } from "@/lib/payroll-calc";

describe("money on screen", () => {
  it("shows both paise digits or none, with Indian commas", () => {
    expect(fmtINR(125742.3)).toBe("₹1,25,742.30");
    expect(fmtINR(1093.41)).toBe("₹1,093.41");
    expect(fmtINR(3180)).toBe("₹3,180");
    expect(fmtINR(0)).toBe("₹0");
    expect(fmtINR(-12.5)).toBe("-₹12.50");
  });
});
