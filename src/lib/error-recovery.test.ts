import { describe, expect, it } from "vitest";
import { isNetworkError, isStaleBuildError, takeAttempt } from "./error-recovery";

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("error recovery", () => {
  it("spots stale page files and network failures", () => {
    expect(isStaleBuildError(new TypeError("Failed to fetch dynamically imported module: /assets/x.js"))).toBe(true);
    expect(isStaleBuildError(new Error("x is undefined"))).toBe(false);
    expect(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'component')"))).toBe(true);
    expect(isNetworkError(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(isNetworkError(new Error("anything"), false)).toBe(true);
    expect(isNetworkError(new Error("x is undefined"), true)).toBe(false);
  });
  it("allows a limited number of attempts per window", () => {
    const s = mem();
    expect(takeAttempt(s, "k", 2, 120_000, 0)).toBe(true);
    expect(takeAttempt(s, "k", 2, 120_000, 1_000)).toBe(true);
    expect(takeAttempt(s, "k", 2, 120_000, 2_000)).toBe(false);
    expect(takeAttempt(s, "k", 2, 120_000, 121_500)).toBe(true);
  });
});
