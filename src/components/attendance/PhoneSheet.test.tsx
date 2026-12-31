// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dutyText, type DutyKey } from "@/lib/duty-words";
import { boxCells } from "@/lib/phone-sheet";
import { PhoneSheet, type PhoneSheetRow } from "./PhoneSheet";

vi.mock("@/lib/duty-language", () => ({
  useDutyLanguage: () => ({ lang: "en", available: false, t: (k: DutyKey, v?: Record<string, string | number>) => dutyText("en", k, v), choice: (e: string) => e }),
}));

const row = (key: string, over: Partial<PhoneSheetRow> = {}): PhoneSheetRow =>
  ({ key, name: `TEST ${key}`, employeeCode: key, designation: "Security Guard", doj: "", otOnly: false, reliever: false, ...over });
const rows = [row("a"), row("b"), row("c", { otOnly: true }), row("d", { doj: "2026-12-11" }), row("v", { vacant: true })];
const dates = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"];
const days = dates.map((date) => ({ date, day: Number(date.slice(8)), weekday: "Mon" }));
const today = "2026-12-11";

it("a box in any direction leaves out future days, days before joining, vacant posts and marks on OT-only lines", () => {
  expect(boxCells(rows, dates, { line: "mark", r1: 4, r2: 0, d1: 3, d2: 1 }, today)).toEqual([
    "a|2026-12-10", "a|2026-12-11", "b|2026-12-10", "b|2026-12-11", "d|2026-12-11",
  ]);
  expect(boxCells(rows, dates, { line: "ot", r1: 2, r2: 2, d1: 0, d2: Number.MAX_SAFE_INTEGER }, today)).toEqual(["c|2026-12-09", "c|2026-12-10", "c|2026-12-11"]);
});

let host: HTMLElement;
let root: Root;
const calls = { onPresent: vi.fn(), onPickMark: vi.fn(), onPickOt: vi.fn(), onVacant: vi.fn() };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Element.prototype.scrollBy = vi.fn() as never;
  Object.values(calls).forEach((f) => f.mockReset());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  host.remove();
});
const draw = (over: Partial<React.ComponentProps<typeof PhoneSheet>> = {}) => act(async () => root.render(
  <PhoneSheet days={days} date={today} todayStr={today} editable rows={rows} colorOf={() => "#0a0"} codeAt={() => ""} otAt={() => 0} picking={false} {...calls} {...over} />,
));
const cell = (r: number, d: number, line = "mark") => host.querySelector<HTMLElement>(`[data-cell="${r},${d},${line}"]`)!;
const tap = (el: Element) => act(async () => (el as HTMLElement).click());

it("tap an empty day = P at once; a marked day asks; the line below asks for OT", async () => {
  let done: () => void = () => {};
  calls.onPresent.mockImplementation(() => new Promise<void>((r) => { done = r; }));
  await draw({ codeAt: (k) => (k === "b" ? "A" : "") });
  await tap(cell(0, 1));
  expect(calls.onPresent).toHaveBeenCalledWith(["a|2026-12-10"]);
  expect(cell(0, 1).textContent).toBe("P");
  await tap(cell(0, 1)); // still saving: nothing twice
  expect(calls.onPresent).toHaveBeenCalledTimes(1);
  await act(async () => done());
  await tap(cell(1, 1));
  expect(calls.onPickMark).toHaveBeenCalledWith(["b|2026-12-10"]);
  await tap(cell(0, 1, "ot"));
  expect(calls.onPickOt).toHaveBeenCalledWith(["a|2026-12-10"]);
});

it("closed cells and a locked sheet take no tap", async () => {
  await draw();
  await tap(cell(0, 3)); // future
  await tap(cell(2, 1)); // OT-only line
  await tap(cell(3, 0)); // before joining
  await draw({ editable: false });
  await tap(cell(0, 1));
  await tap(cell(0, 1, "ot"));
  Object.values(calls).forEach((f) => expect(f).not.toHaveBeenCalled());
});

it("hold and drag picks the box and does not also count as a tap; a quick swipe picks nothing", async () => {
  vi.useFakeTimers();
  await draw();
  const touch = (type: string, el: Element, x: number, y: number) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
    el.dispatchEvent(e);
    return e;
  };
  const from = cell(0, 0);
  await act(async () => { touch("touchstart", from, 10, 10); touch("touchmove", from, 60, 10); vi.advanceTimersByTime(400); touch("touchend", from, 60, 10); });
  expect(calls.onPickMark).not.toHaveBeenCalled();
  document.elementFromPoint = () => cell(1, 1);
  await act(async () => { touch("touchstart", from, 10, 10); vi.advanceTimersByTime(300); });
  await act(async () => { expect(touch("touchmove", from, 60, 60).defaultPrevented).toBe(true); });
  await act(async () => { expect(touch("touchend", from, 60, 60).defaultPrevented).toBe(true); from.click(); });
  expect(calls.onPickMark).toHaveBeenCalledTimes(1);
  expect(calls.onPickMark).toHaveBeenCalledWith(["a|2026-12-09", "a|2026-12-10", "b|2026-12-09", "b|2026-12-10"]);
  expect(calls.onPresent).not.toHaveBeenCalled();
});

it("a date, a name, and everyone present each cover the right people", async () => {
  await draw({ codeAt: (k) => (k === "b" ? "A" : "") });
  await tap(host.querySelector('[data-day="2026-12-10"] button')!);
  expect(calls.onPickMark).toHaveBeenLastCalledWith(["a|2026-12-10", "b|2026-12-10"]);
  await tap(host.querySelector('[aria-label="TEST d: mark all days"]')!);
  expect(calls.onPickMark).toHaveBeenLastCalledWith(["d|2026-12-11"]);
  await tap([...host.querySelectorAll("button")].find((b) => /present/i.test(b.textContent ?? ""))!);
  expect(calls.onPresent).toHaveBeenCalledWith(["a|2026-12-11", "d|2026-12-11"]);
});

it("a day worked as OT only is not an empty day: a tap asks, and everyone present leaves it out", async () => {
  await draw({ otAt: (k) => (k === "a" ? 8 : 0) });
  expect(cell(0, 2).textContent).toBe("");
  await tap(cell(0, 2));
  expect(calls.onPresent).not.toHaveBeenCalled();
  expect(calls.onPickMark).toHaveBeenCalledWith(["a|2026-12-11"]);
  await tap([...host.querySelectorAll("button")].find((b) => /present/i.test(b.textContent ?? ""))!);
  expect(calls.onPresent).toHaveBeenCalledWith(["b|2026-12-11", "d|2026-12-11"]);
});
