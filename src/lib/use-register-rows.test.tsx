// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHeld, useSeenBySite, useSettled } from "./use-register-rows";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.useRealTimers());

function render<P>(hook: (p: P) => unknown) {
  const out: { value: unknown } = { value: undefined };
  const Probe = ({ p }: { p: P }) => {
    out.value = hook(p);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  return { set: (p: P) => act(() => root.render(<Probe p={p} />)), out };
}

describe("register rows", () => {
  it("settles only after typing stops", () => {
    vi.useFakeTimers();
    const h = render((q: string) => useSettled(q, 300));
    h.set("");
    h.set("a");
    act(() => void vi.advanceTimersByTime(200));
    h.set("ab");
    act(() => void vi.advanceTimersByTime(200));
    expect(h.out.value).toBe("");
    act(() => void vi.advanceTimersByTime(150));
    expect(h.out.value).toBe("ab");
  });

  it("holds the page's sites while someone types", () => {
    const h = render((p: { ids: string[]; typing: boolean }) => useHeld(p.ids, p.typing));
    const first = ["s1"];
    h.set({ ids: first, typing: false });
    h.set({ ids: ["s2"], typing: true });
    expect(h.out.value).toBe(first);
    h.set({ ids: ["s2"], typing: false });
    expect(h.out.value).toEqual(["s2"]);
  });

  it("keeps figures already seen, and starts afresh for another month", () => {
    const h = render((p: { ids: string[]; data?: Set<string>; month: string }) =>
      useSeenBySite(p.ids, p.data, (d, id) => d.has(id), p.month),
    );
    const at = () => Object.fromEntries(h.out.value as Map<string, boolean>);
    h.set({ ids: ["s1", "s2"], data: new Set(["s1"]), month: "dec" });
    expect(at()).toEqual({ s1: true, s2: false });
    h.set({ ids: ["s2", "s3"], data: undefined, month: "dec" });
    expect(at()).toEqual({ s1: true, s2: false });
    h.set({ ids: ["s2", "s3"], data: new Set(["s2"]), month: "dec" });
    expect(at()).toEqual({ s1: true, s2: true, s3: false });
    h.set({ ids: ["s2", "s3"], data: undefined, month: "nov" });
    expect(at()).toEqual({});
  });
});
