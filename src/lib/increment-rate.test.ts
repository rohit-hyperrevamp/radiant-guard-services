import { describe, expect, it } from "vitest";
import { onIncrementRate } from "./contract-gst";

describe("client annexure's Increment columns", () => {
  it("follow the contract's own service limit", () => {
    expect(onIncrementRate("2025-10-01", "2026-11-21", 12)).toBe(true);
    expect(onIncrementRate("2025-10-01", "2026-11-21", 24)).toBe(false);
    expect(onIncrementRate("2024-11-21", "2026-11-21", 24)).toBe(true);
    expect(onIncrementRate("2024-11-22", "2026-11-21", 24)).toBe(false);
    expect(onIncrementRate(null, "2026-11-21", 24)).toBe(false);
  });
});
