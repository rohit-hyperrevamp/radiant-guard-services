import { describe, expect, it, vi } from "vitest";

describe("maps on devices without 3D graphics", () => {
  it("uses the picture map, so the page never breaks", async () => {
    vi.stubGlobal("document", {
      documentElement: { classList: { contains: () => false } },
      createElement: () => ({ getContext: () => null }),
    });
    vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
    const { attachModernBasemap, canDrawVectorMap } = await import("./modern-map");
    expect(canDrawVectorMap()).toBe(false);
    const added: string[] = [];
    const L = { tileLayer: (url: string) => ({ addTo: () => added.push(url), remove() {}, bringToBack() {} }) };
    const map = { getContainer: () => ({ classList: { add() {}, remove() {} }, dataset: {} }), once() {}, on() {}, off() {} };
    attachModernBasemap(L as never, map as never, { switcher: false, initial: "map" });
    await new Promise((r) => setTimeout(r, 0));
    expect(added[0]).toContain("opentopomap");
    vi.unstubAllGlobals();
  });
});
