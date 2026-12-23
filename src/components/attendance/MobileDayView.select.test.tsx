// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MobileDayView, selectionCells, type DayViewRow } from "./MobileDayView";

const row = (key: string, over: Partial<DayViewRow> = {}): DayViewRow =>
  ({ key, name: `TEST ${key}`, employeeCode: key, designation: "Security Guard", doj: "", otOnly: false, vacant: false, ...over }) as DayViewRow;
const rows = [row("a"), row("b"), row("c", { otOnly: true }), row("d", { doj: "2026-12-11" }), row("v", { vacant: true, name: "" })];
const codes = [
  { code: "P", label: "Present", color: "#0a0" },
  { code: "A", label: "Absent", color: "#a00" },
  { code: "WO", label: "Weekly off", color: "#00a" },
];
const dates = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"];

it("marks picked people on picked days, never a future day, a day before joining or a vacant post", () => {
  const all = new Set(rows.map((r) => r.key));
  expect(selectionCells(rows, all, ["2026-12-11", "2026-12-10", "2026-12-12"], { todayStr: "2026-12-11" })).toEqual([
    "a|2026-12-10", "a|2026-12-11", "b|2026-12-10", "b|2026-12-11", "d|2026-12-11",
  ]);
  // An extra-duty-only line takes Extra Duty, not a day code.
  expect(selectionCells(rows, new Set(["c"]), ["2026-12-10"], { todayStr: "2026-12-11" })).toEqual([]);
  expect(selectionCells(rows, new Set(["c"]), ["2026-12-10"], { todayStr: "2026-12-11", extraDuty: true })).toEqual(["c|2026-12-10"]);
});

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as never;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function Harness({ onApplyCode, onApplyEd, editable = true }: { onApplyCode: (c: string[], code: string) => void; onApplyEd: (c: string[]) => void; editable?: boolean }) {
  const [date, setDate] = React.useState("2026-12-11");
  return (
    <MobileDayView
      dates={dates} date={date} onDate={setDate} todayStr="2026-12-11" editable={editable} rows={rows} codes={codes}
      codeAt={() => ""} edHoursAt={() => 0} onSet={vi.fn()} onMarkRest={vi.fn()} onMore={vi.fn()} onEd={vi.fn()} onVacant={vi.fn()}
      onApplyCode={onApplyCode} onApplyEd={onApplyEd}
    />
  );
}
const button = (match: (b: HTMLButtonElement) => boolean) => [...host.querySelectorAll("button")].find(match)!;
const byText = (t: string) => button((b) => b.textContent?.trim() === t);
const byLabel = (t: string) => button((b) => (b.getAttribute("aria-label") ?? "").startsWith(t));
const tap = (b: HTMLButtonElement) => act(async () => b.click());

it("Select → tick people → add a day → one code and Extra Duty go to every picked cell", async () => {
  const onApplyCode = vi.fn();
  const onApplyEd = vi.fn();
  await act(async () => root.render(<Harness onApplyCode={onApplyCode} onApplyEd={onApplyEd} />));
  await tap(byText("Select"));
  expect(byLabel("Mark selected: Present").disabled).toBe(true);
  await tap(byLabel("TEST a"));
  await tap(byLabel("TEST b"));
  const day10 = button((b) => b.getAttribute("aria-pressed") === "false" && /10/.test(b.textContent ?? ""));
  await tap(day10);
  await tap(byLabel("Extra duty for selected"));
  expect(onApplyEd).toHaveBeenCalledWith(["a|2026-12-10", "a|2026-12-11", "b|2026-12-10", "b|2026-12-11"]);
  await tap(byLabel("Mark selected: Present"));
  expect(onApplyCode).toHaveBeenCalledWith(["a|2026-12-10", "a|2026-12-11", "b|2026-12-10", "b|2026-12-11"], "P");
  // Ticks clear after a code so the next group starts clean.
  expect(host.querySelectorAll('[role="checkbox"][aria-checked="true"]').length).toBe(0);
  await tap(byText("Done"));
  expect(host.querySelector("[data-multi-select]")).toBeNull();
});

it("a read-only sheet has no Select", async () => {
  await act(async () => root.render(<Harness editable={false} onApplyCode={vi.fn()} onApplyEd={vi.fn()} />));
  expect(byText("Select")).toBeUndefined();
});
