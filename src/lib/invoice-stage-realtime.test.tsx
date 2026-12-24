// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ handlers: {} as Record<string, ((p: unknown) => void)[]> }));
vi.mock("@/integrations/supabase/client", () => {
  const channel = { on: (_e: string, o: { table: string }, fn: (p: unknown) => void) => { (h.handlers[o.table] ??= []).push(fn); return channel; }, subscribe: () => channel };
  return { supabase: { channel: () => channel, removeChannel: () => {} } };
});
import { FINAL_INVOICE_KEY_ROOT, invoiceChangeKeyMatches, PERIOD_STATUS_QK, REALTIME_REFRESH_MS, useAttendanceMoneyRealtime } from "./period-status";
import { useDashboardMoneyRealtime } from "./dashboard-realtime-hooks";
import { FINAL_INVOICE_QK } from "./final-invoice";

const status = [PERIOD_STATUS_QK, "register-all", "u1:2026-08-21:2026-09-20|u2:2026-09-01:2026-09-30"];
const finals = [FINAL_INVOICE_QK, "u1,u2", "2026-08-21", "2026-10-20"];
const money = ["finance-charter-contracts", "u1:2026-08-21:2026-09-20"];
const change = { new: { id: "x", unit_id: "u1", period_end: "2026-09-20" }, old: {} };

describe("a final invoice generated or reopened by someone else", () => {
  let qc: QueryClient;
  let root: Root | null = null;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const stale = () => [status, finals, money].map((k) => !!qc.getQueryState(k)?.isInvalidated);
  beforeEach(() => { h.handlers = {}; vi.useFakeTimers(); qc = new QueryClient(); for (const k of [status, finals, money]) qc.setQueryData(k, 1); });
  afterEach(() => { act(() => root?.unmount()); root = null; vi.useRealTimers(); });
  const mount = (hook: () => void) => { const C = () => { hook(); return null; }; root = createRoot(document.createElement("div")); act(() => root!.render(createElement(QueryClientProvider, { client: qc }, createElement(C)))); };

  it("uses the same key as the final invoice reads", () => expect(FINAL_INVOICE_KEY_ROOT).toBe(FINAL_INVOICE_QK));

  it("matches the site's stage and number only", () => {
    const t = [{ unitId: "u1", month: "2026-09" }];
    expect([status, finals, money].map((k) => invoiceChangeKeyMatches(k, t))).toEqual([true, true, false]);
    expect(invoiceChangeKeyMatches([FINAL_INVOICE_QK, "u9", null, null], t)).toBe(false);
    expect([status, finals, money].map((k) => invoiceChangeKeyMatches(k, ["all"]))).toEqual([true, true, false]);
  });

  it("registers refresh once per window, without recalculating money", () => {
    const onTargets = vi.fn();
    mount(() => useAttendanceMoneyRealtime(onTargets));
    act(() => { h.handlers.final_invoice_units!.forEach((f) => { f(change); f({ new: {}, old: { id: "x" } }); }); });
    expect(stale()).toEqual([false, false, false]);
    act(() => { vi.advanceTimersByTime(REALTIME_REFRESH_MS); });
    expect(stale()).toEqual([true, true, false]);
    expect(onTargets).not.toHaveBeenCalled();
  });

  it("dashboards refresh their stage counts", () => {
    mount(() => useDashboardMoneyRealtime());
    act(() => { h.handlers.final_invoice_units!.forEach((f) => f(change)); });
    expect(stale()).toEqual([true, false, false]);
  });
});
