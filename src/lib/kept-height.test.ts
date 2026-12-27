import { afterEach, describe, expect, it, vi } from "vitest";
import { readKeptHeight } from "./kept-height";

const store = (v: string | null) => vi.stubGlobal("localStorage", { getItem: () => v });
afterEach(() => vi.unstubAllGlobals());

describe("readKeptHeight", () => {
  it("uses the last height, or the usual one when nothing sensible is kept", () => {
    store("425"); expect(readKeptHeight("x", 120)).toBe(425);
    for (const bad of [null, "", "abc", "3", "99999"]) { store(bad); expect(readKeptHeight("x", 120)).toBe(120); }
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(readKeptHeight("x", 120)).toBe(120);
  });
});
