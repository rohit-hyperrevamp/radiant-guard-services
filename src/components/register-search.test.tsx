// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Object.defineProperty(document, "fonts", { value: { ready: new Promise(() => {}) } });

const askedFor = vi.hoisted(() => [] as string[][]);
const statuses = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/lib/use-register-periods", () => ({
  useRegisterPeriods: (ids: string[]) => {
    askedFor.push(ids);
    const p = { start: "2026-12-01", end: "2026-12-31", mtdEnd: "2026-12-25", totalDays: 31, elapsedDays: 25 };
    return {
      periods: new Map(ids.map((id) => [id, p])),
      periodsReady: true,
      isLoading: false,
      error: null,
      outsideContract: new Set(["s4"]),
      statusesQ: { data: statuses, isSuccess: true, isLoading: false },
    };
  },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) => select({ location: { pathname: "/admin/attendance", searchStr: "" } }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) }, rpc: () => new Promise(() => {}), from: () => { throw new Error("offline"); } } }));
vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => ({ can: () => true, canAction: () => false, isSuperAdmin: false }) }));
vi.mock("@/lib/period-status", async (original) => ({ ...(await original<object>()), useAttendanceMoneyRealtime: () => {} }));
vi.mock("@/lib/final-invoice", async (original) => ({ ...(await original<object>()), useFinalInvoicesForUnits: () => ({ data: new Map() }) }));
vi.mock("@/lib/invoice-payments", async (original) => ({ ...(await original<object>()), useInvoicePayments: () => ({ data: [] }) }));

import { AttendanceCharter } from "./AttendanceCharter";
import { FinanceCharter } from "./FinanceCharter";

const site = (id: string, code: string, name: string) => ({
  id, code, name, location: "", branch_id: null, customer_id: "o", customer_name: "Org", customer_code: "O1", billing_state: null, billing_city: null,
  contract_codes: [], contract_end: null, active_employee_count: 0, guard_count: 0, security_guards: [],
});
const units = [site("s1", "X1", "Alpha Blake Tower"), site("s2", "X2", "Lake Tower"), site("s3", "X3", "Mango House"), site("s4", "X4", "Lake Tower Old")];

beforeEach(() => {
  askedFor.length = 0;
});

describe.each([
  ["attendance", (query: string) => <AttendanceCharter units={units} monthIdx={11} year={2026} query={query} onQueryChange={() => {}} windowsByUnit={new Map()} />],
  ["payroll", (query: string) => <FinanceCharter mode="payroll" units={units} monthIdx={11} year={2026} query={query} onQueryChange={() => {}} windowsByUnit={new Map()} />],
] as const)("%s register search", (_name, view) => {
  it("only picks rows: dates and statuses keep the same sites, best match first, counts follow the search", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const box = document.createElement("div");
    const root = createRoot(box);
    const show = async (q: string) => act(async () => root.render(<QueryClientProvider client={client}>{view(q)}</QueryClientProvider>));
    await show("");
    const before = [...askedFor.at(-1)!].sort();
    expect(before).toEqual(["s1", "s2", "s3", "s4"]);
    expect(box.textContent).toContain("Mango House");

    await show("lake tower");
    expect(new Set(askedFor.map((ids) => [...ids].sort().join())).size).toBe(1);
    const text = box.textContent!;
    expect(text).not.toContain("Mango House");
    expect(text).not.toContain("Lake Tower Old");
    // "Lake Tower" is the name itself, so it comes before the A–Z first "Alpha Blake Tower".
    expect(text.indexOf("Lake Tower")).toBeLessThan(text.indexOf("Alpha Blake Tower"));
    expect(text).toContain("2 sites");
    await act(async () => root.unmount());
  });
});
