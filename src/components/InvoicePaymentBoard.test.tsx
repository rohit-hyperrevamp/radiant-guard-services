// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

const data: Record<string, unknown[]> = {
  final_invoices: [
    { id: "a", invoice_no: "T/1", party_name: "Test client one", total_value: 1000, invoice_date: "2026-12-01", part_key: "main" },
    { id: "b", invoice_no: "T/2", party_name: "Test client two", total_value: 500, invoice_date: "2026-12-02", part_key: "main" },
  ],
  final_invoice_units: ["a", "b"].map((x) => ({ id: x, final_invoice_id: x, unit_id: `u${x}`, period_start: "2026-11-01", period_end: "2026-11-30" })),
  invoice_payments: [{ id: "p", final_invoice_id: "b", amount: 500, tds: 0, closes_invoice: false, received_on: "2026-12-05" }],
  attendance_sheets: [{ id: "s", unit_id: "ub", period_start: "2026-11-01", period_end: "2026-11-30" }],
};
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "not", "neq"]) q[m] = () => q;
      q.range = async () => ({ data: data[t], error: null });
      return q;
    },
  },
}));
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a> }));

it("shows what is pending and what is complete, and switches lists", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { InvoicePaymentBoard } = await import("./InvoicePaymentBoard");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><InvoicePaymentBoard /></QueryClientProvider>));
  await vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toContain("Test client one"); });
  expect(host.textContent).toContain("₹1,000.00 to come");
  expect(host.textContent).toContain("₹500.00 received");
  expect(host.textContent).not.toContain("Test client two");
  const part = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Part paid"))!;
  await act(async () => part.click());
  expect(host.textContent).toContain("Nothing here.");
  await act(async () => root.unmount());
});
