import { describe, expect, it } from "vitest";
import { formatDate, formatMoney } from "./format";

describe("formatMoney", () => {
  it("uses Indian commas and shows both paise digits or none", () => {
    expect(formatMoney(125742.3)).toBe("₹1,25,742.30");
    expect(formatMoney(3180)).toBe("₹3,180");
    expect(formatMoney(0)).toBe("₹0");
    expect(formatMoney(null)).toBe("—");
    expect(formatMoney(Number.NaN)).toBe("—");
  });
});

describe("formatDate", () => {
  it("puts the day first", () => expect(formatDate("2026-12-05")).toBe("05 Dec 2026"));
  it("uses India time, whatever the computer is set to", () => {
    expect(formatDate("2026-12-04T20:00:00Z")).toBe("05 Dec 2026");
    expect(formatDate("2026-12-05T10:35:00Z", true)).toMatch(/^05 Dec 2026, 4:05\spm$/i);
  });
  it("shows a dash when there is no date", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("not a date")).toBe("—");
  });
});
