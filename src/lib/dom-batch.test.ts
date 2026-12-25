// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changedTables, frameBatch, labelTable } from "./dom-batch";
import { watchEmployment } from "./employment-watch";

const show = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  Object.defineProperty(document, "hidden", { configurable: true, value: state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
};
beforeEach(() => {
  vi.useFakeTimers();
  show("visible");
});
afterEach(() => vi.useRealTimers());

describe("page watchers", () => {
  it("handles many changes once per frame, each item once", () => {
    const run = vi.fn();
    const batch = frameBatch<string>(run);
    batch.add("a", "b");
    batch.add("a");
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(run).toHaveBeenCalledTimes(1);
    expect([...run.mock.calls[0][0]]).toEqual(["a", "b"]);
    batch.add("c");
    batch.stop();
    vi.advanceTimersByTime(2000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("labels only the table a new row belongs to, and ignores changes inside a cell", async () => {
    document.body.innerHTML =
      `<table class="t" id="one"><thead><tr><th>Name</th><th>Amount</th></tr></thead><tbody></tbody></table>` +
      `<table class="t" id="two"><thead><tr><th>Site</th></tr></thead><tbody><tr><td><b></b></td></tr></tbody></table>`;
    const seen: MutationRecord[] = [];
    const observer = new MutationObserver((records) => seen.push(...records));
    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelector("#one tbody")!.innerHTML = "<tr><td>Asha</td><td>10</td></tr>";
    document.querySelector("#two b")!.append(document.createElement("i"));
    seen.push(...observer.takeRecords());
    observer.disconnect();
    const tables = changedTables(seen, "table.t");
    expect(tables.map((t) => t.id)).toEqual(["one"]);
    tables.forEach(labelTable);
    expect([...document.querySelectorAll("#one td")].map((td) => td.getAttribute("data-label"))).toEqual(["Name", "Amount"]);
  });
});

describe("still working here?", () => {
  it("asks every minute on screen, never while hidden, and at once when the tab comes back", async () => {
    const check = vi.fn(async () => {});
    const stop = watchEmployment(check);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check).toHaveBeenCalledTimes(2);
    show("hidden");
    await vi.advanceTimersByTimeAsync(600_000);
    expect(check).toHaveBeenCalledTimes(2);
    show("visible");
    expect(check).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5_000);
    show("hidden");
    show("visible");
    expect(check).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(check).toHaveBeenCalledTimes(4);
  });

  it("window focus asks at most every 30 seconds", async () => {
    const check = vi.fn(async () => {});
    const stop = watchEmployment(check);
    await vi.advanceTimersByTimeAsync(10_000);
    window.dispatchEvent(new Event("focus"));
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    window.dispatchEvent(new Event("focus"));
    expect(check).toHaveBeenCalledTimes(2);
    stop();
  });

  it("coming back while a check hangs still asks again", async () => {
    let finish = () => {};
    const check = vi.fn(() => new Promise<void>((done) => (finish = done)));
    const stop = watchEmployment(check);
    show("hidden");
    show("visible");
    expect(check).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
  });
});
