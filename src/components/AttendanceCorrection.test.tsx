// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, workOut } = vi.hoisted(() => ({ rpc: vi.fn(), workOut: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn(), storage: { from: vi.fn() }, auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, channel: () => ({}) } }));
vi.mock("@tanstack/react-router", async (o) => ({ ...(await o<object>()), Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a> }));
vi.mock("@/lib/attendance-correction-api", async (o) => ({ ...(await o<object>()), workOutDifference: workOut, loadMuster: async () => ({ entries: [], rules: { dates: [], codes: [], ph: null, phDayValue: 0, phExcluded: [], phExcludedDays: [], woAsPresent: false }, people: new Map(), roles: new Map() }) }));
import { CorrectionApproval, CorrectionButton, CorrectionHistory } from "./AttendanceCorrection";

const day = { candidate_id: "g1", designation_id: "d1", shift_hours: 12, is_reliever: false, date: "2026-11-01", before_code: "P", before_ed: 0, code: "A", ed: 0 };
const correction = {
  id: "c1", unit_id: "u1", period_start: "2026-11-01", period_end: "2026-11-30", correction_no: 1, status: "draft", base_version: 1, new_version: null, reason: "One day absent",
  files: [{ path: "corrections/c1/a.pdf", name: "a.pdf" }], old_files: [], changes: [day], applied_changes: null, side_changes: null, print: "p",
  duties: [{ candidate_id: "g1", before: 26, after: 25, diff: -1 }], bill: { before: 40000, after: 39000, diff: -1000 }, pay: { lines: [{ candidate_id: "g1", before: 20000, after: 19200, gross: -900, deductions: -100, net: -800, employer: -50 }], net: -800, employer: -50 },
  has_bill: true, has_pay: true, client_choice: null, guard_choices: {}, by: "Office", decided_by_name: null, created_at: "2026-12-10T05:00:00Z", submitted_at: null, decided_at: null,
  people: { g1: { code: "E1", name: "Asha" } }, events: [{ id: 1, at: "2026-12-10T05:00:00Z", action: "started", note: "", by: "Office" }],
  invoices: null, invoice_now: "X/1", payroll_paid: null, pay_posted: false, arrears: null,
};
const state = { can_view: true, can_raise: true, can_decide: false, see_bill: true, see_pay: true, block: null, version: 1, invoice_no: "X/1", invoice_sites: 1, payroll_paid: true, corrections: [] as object[] };

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  HTMLElement.prototype.scrollTo = vi.fn() as never;
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  rpc.mockReset(); workOut.mockReset();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const show = async (ui: React.ReactNode, s: unknown, error: unknown = null) => {
  rpc.mockImplementation(async (fn: string) => (fn === "attendance_correction_state" ? { data: s, error } : { data: null, error: null }));
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => { await act(async () => { button(t)!.click(); await new Promise((r) => setTimeout(r, 20)); }); };
const P = { unitId: "u1", start: "2026-11-01", end: "2026-11-30" };

describe("Client sent a correction", () => {
  it("hides itself before the database has it, for people without rights, and while attendance is not approved", async () => {
    const all = <><CorrectionButton {...P} siteLabel="Site" /><CorrectionHistory {...P} /></>;
    await show(all, null, { code: "PGRST202", message: "not found" });
    expect(host.textContent).toBe("");
    await show(all, { can_view: false });
    expect(host.textContent).toBe("");
    await show(all, { ...state, block: "This attendance is not approved yet, so change the days on the sheet itself." });
    expect(host.textContent).toBe("");
  });
  it("walks from the sheet to the choice, and a money choice is saved only when a person taps it", async () => {
    await show(<CorrectionButton {...P} siteLabel="Site" />, { ...state, corrections: [correction] });
    await press("Finish client correction");
    expect(document.body.textContent).toContain("Sheet the client sent");
    await press("Next");
    expect(document.body.textContent).toContain("Asha");
    await press("Next");
    expect(document.body.textContent).toContain("40,000");
    expect(workOut).not.toHaveBeenCalled();
    await press("Next");
    expect(document.body.textContent).toContain("billed ₹1,000 too much");
    expect(rpc.mock.calls.some(([fn]) => fn === "attendance_correction_money")).toBe(false);
    await press("Leave it");
    expect(rpc).toHaveBeenCalledWith("attendance_correction_money", expect.objectContaining({ _guard_choices: { g1: "leave" }, _client_choice: null, _bill: null }));
  });
  it("gives the approver fresh figures and says what is still open", async () => {
    workOut.mockResolvedValue({ duties: [], side: [], bill: null, pay: null, billError: null, payError: null });
    await show(<CorrectionApproval canAct payload={{ correction_id: "c1", unit_id: "u1", period_start: P.start, period_end: P.end }} />, { ...state, can_decide: true, corrections: [{ ...correction, status: "submitted" }] });
    expect(workOut).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Choose what to do with the invoice difference");
    expect(host.textContent).toContain("Choose for 1 guard");
  });
  it("keeps before, after, the sheet, who and what was done in the history", async () => {
    await show(<CorrectionHistory {...P} />, { ...state, corrections: [{ ...correction, status: "approved", new_version: 2, applied_changes: [{ ...day, unit_code: "S1" }], client_choice: "next_invoice", invoices: [{ invoice_no: "X/1" }], payroll_paid: true, arrears: { status: "added", start: "2026-12-01", end: "2026-12-31", invoice_no: null } }] });
    for (const t of ["Correction 1", "version 1 → 2", "a.pdf", "Difference is on the next invoice", "Open payroll", "Office"]) expect(host.textContent).toContain(t);
    expect(button("Work out again")).toBeUndefined();
  });
});
