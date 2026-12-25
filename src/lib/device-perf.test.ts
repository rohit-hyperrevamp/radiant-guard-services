// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { decideLite, decideSlowNet, EFFECTS_KEY, isLite, isSlowNet, PERF_BOOT, pollMs, setEffectsChoice } from "./device-perf";

const root = document.documentElement;
function device(memory?: number, cores?: number, coarse = false, conn?: object) {
  const set = (k: string, v: unknown) => Object.defineProperty(navigator, k, { value: v, configurable: true });
  set("deviceMemory", memory);
  set("hardwareConcurrency", cores);
  set("connection", conn);
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
}
const boot = () => {
  root.removeAttribute("data-perf");
  root.removeAttribute("data-net");
  new Function(PERF_BOOT)();
};
afterEach(() => {
  localStorage.clear();
  root.removeAttribute("data-perf");
  root.removeAttribute("data-net");
  vi.restoreAllMocks();
});

describe("device perf", () => {
  it("decides by memory, cores and pointer; unknown = full", () => {
    expect(decideLite({})).toBe(false);
    expect(decideLite({ memory: 2, cores: 8 })).toBe(true);
    expect(decideLite({ memory: 4, cores: 8, coarsePointer: true })).toBe(true);
    expect(decideLite({ memory: 4, cores: 8 })).toBe(false);
    expect(decideLite({ memory: 4, cores: 4 })).toBe(true);
    expect(decideLite({ cores: 2 })).toBe(true);
    expect(decideLite({ cores: 4, coarsePointer: true })).toBe(false);
    expect(decideLite({ memory: 8, cores: 8, coarsePointer: true })).toBe(false);
    expect(decideLite({ memory: 1 }, "full")).toBe(false);
    expect(decideLite({ memory: 32 }, "light")).toBe(true);
  });

  it("the before-paint script gives the same answer in every case", () => {
    for (const memory of [undefined, 1, 2, 4, 8])
      for (const cores of [undefined, 2, 4, 8])
        for (const coarse of [true, false])
          for (const choice of ["auto", "full", "light"] as const) {
            device(memory, cores, coarse);
            localStorage.setItem(EFFECTS_KEY, choice);
            boot();
            expect(isLite(), `${memory}/${cores}/${coarse}/${choice}`).toBe(decideLite({ memory, cores, coarsePointer: coarse }, choice));
          }
    for (const conn of [undefined, {}, { saveData: true }, ...["slow-2g", "2g", "3g", "4g"].map((effectiveType) => ({ effectiveType }))]) {
      device(8, 8, false, conn);
      boot();
      expect(isSlowNet()).toBe(decideSlowNet(conn));
    }
  });

  it("the profile choice applies at once and Automatic forgets it", () => {
    device(8, 8);
    setEffectsChoice("light");
    expect(isLite()).toBe(true);
    setEffectsChoice("auto");
    expect(isLite()).toBe(false);
    expect(localStorage.getItem(EFFECTS_KEY)).toBeNull();
  });

  it("display polls run half as often on weak devices, slow internet or a hidden tab", () => {
    expect(pollMs(30_000)).toBe(30_000);
    root.setAttribute("data-net", "slow");
    expect(pollMs(30_000)).toBe(60_000);
    root.setAttribute("data-perf", "lite");
    expect(pollMs(30_000)).toBe(60_000);
    root.removeAttribute("data-net");
    root.removeAttribute("data-perf");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    expect(pollMs(30_000)).toBe(60_000);
  });
});
