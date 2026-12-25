// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { quietImportRunning, quietly } from "./quiet-import";
import { readyModule } from "./ready-module";

describe("screens fetched ahead of time", () => {
  it("a failed background download is quiet and is tried again", async () => {
    let quietDuring = false;
    const load = vi
      .fn<() => Promise<{ A: () => null } | undefined>>()
      .mockImplementationOnce(async () => {
        quietDuring = quietImportRunning();
        throw new Error("Failed to fetch dynamically imported module");
      })
      .mockResolvedValue({ A: () => null });
    const screens = readyModule(load);
    expect(await screens.preload()).toBe(false);
    expect(quietDuring).toBe(true);
    expect(quietImportRunning()).toBe(false);
    expect(await screens.preload()).toBe(true);
    expect(await screens.preload()).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("two callers share one download", async () => {
    const load = vi.fn(async () => ({ A: () => null }));
    const screens = readyModule(load);
    await Promise.all([screens.preload(), screens.preload()]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("a file the browser could not give (undefined) counts as not ready", async () => {
    expect(await readyModule(async () => undefined).preload()).toBe(false);
    expect(await quietly(async () => 1)).toBe(1);
  });

  it("an alert that is due keeps trying until it shows, then opens at once", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const load = vi
      .fn<() => Promise<{ Alert: (p: { site: string }) => React.ReactNode }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ Alert: ({ site }) => <p>Duty at {site}</p> });
    const Alert = readyModule(load).part((m) => m.Alert);
    const box = document.createElement("div");
    const root = createRoot(box);
    await act(async () => root.render(<Alert site="Site A" />));
    expect(box.textContent).toBe("");
    await act(async () => vi.advanceTimersByTimeAsync(1_100));
    expect(box.textContent).toBe("Duty at Site A");

    // Already fetched: no loading step.
    const second = document.createElement("div");
    act(() => createRoot(second).render(<Alert site="Site B" />));
    expect(second.textContent).toBe("Duty at Site B");
    expect(load).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});
