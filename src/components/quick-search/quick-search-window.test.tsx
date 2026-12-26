// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

const go = vi.fn();
const allowed = new Set(["attendance", "employees"]);
const search = { sites: vi.fn(), people: vi.fn(), invoices: vi.fn() };
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ history: { push: go } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u-1" } } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
vi.mock("@/lib/rbac", () => ({
  useCurrentPermissions: () => ({
    can: (m: string) => allowed.has(m), canSub: () => false, canAction: () => false, canSwitch: () => false, canExplicit: () => false,
    canWidget: () => false, isSuperAdmin: false, isFieldOfficer: false, roleKey: "user",
  }),
}));
vi.mock("@/lib/bank-file-api", () => ({ useCanProcessPayroll: () => ({ data: false }) }));
vi.mock("@/components/MyPendingItems", () => ({ useMyPendingItems: () => ({ data: [] }) }));
vi.mock("@/lib/use-manager-scope", () => ({ useOperationalUnitScope: () => ({ isScoped: false, unitIds: new Set() }) }));
vi.mock("@/lib/period-status", () => ({ PERIOD_STATUS_QK: "ps", fetchPeriodStatuses: async () => new Map([["s1", { attendance: "submitted", payroll: "open", invoice: "open" }]]) }));
vi.mock("@/lib/employee-duty-sheet-query", () => ({
  dutiesDenied: () => false,
  employeeDutySheetQuery: (id: string, m: string) => ({ queryKey: ["d", id, m], queryFn: async () => ({ codes: [], sheets: [{ sites: [{ unitId: "s1", code: "CLI1", name: "Test Mill", duties: 12, regular: 10, overtime: 2 }] }] }) }),
}));
const person = { id: "p1", full_name: "Test Guard", employee_code: "T1", mobile: "0000000000", is_enabled: true, status: "active", unit_id: "s1", designation_id: null, photo_thumb_url: null, designation: "Guard" };
vi.mock("@/lib/quick-search-data", () => ({
  isWorking: () => true,
  searchSites: (...a: unknown[]) => search.sites(...a), searchPeople: (...a: unknown[]) => search.people(...a), searchInvoices: (...a: unknown[]) => search.invoices(...a),
  sitePeriod: async () => ({ start: "2026-11-21", end: "2026-12-20", year: 2026, monthIdx: 11 }),
  loadSiteDuties: async () => ({ duties: 12, present: 10, ot: 2, people: 1, lastDay: "2026-12-10", byPerson: new Map([["p1", { present: 10, ot: 2 }]]) }),
  loadSitePeople: async () => [person],
  loadPersonPostings: async () => [{ id: "s1", code: "CLI1", name: "Test Mill" }],
  loadPersonMissing: async () => ({ documents: ["pan"], details: [], due: null, overdue: false }),
  fetchPerson: async () => person,
}));

const text = () => document.querySelector("#quick-search-window")?.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("#quick-search-window button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(label))!;
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); check(); }, { timeout: 4000 });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.scrollIntoView = () => {};
  localStorage.clear();
  search.sites.mockResolvedValue([{ id: "s1", code: "CLI1", name: "Test Mill", location: "Test City", contract_codes: [] }]);
  search.people.mockResolvedValue([]);
  search.invoices.mockResolvedValue([]);
});

it("opens a site, a person inside it, and comes back one level at a time", async () => {
  const { QuickSearchWindow } = await import("./QuickSearchWindow");
  const close = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><QuickSearchWindow open onOpenChange={close} groups={[]} /></QueryClientProvider>));
  const input = document.querySelector<HTMLInputElement>("#quick-search-window input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "test mill");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await until(() => expect(text()).toContain("Test Mill"));
  expect(search.invoices).not.toHaveBeenCalled(); // no Invoice access
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await until(() => expect(text()).toContain("Waiting for approval"));
  expect([...document.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(["Attendance", "Employees"]);
  await act(async () => button("Open attendance").click());
  expect(go).toHaveBeenCalledWith("/admin/attendance/s1?month=11&year=2026&start=2026-11-21&end=2026-12-20");

  await act(async () => document.querySelector<HTMLButtonElement>('[data-tab="employees"]')!.click());
  await until(() => expect(text()).toContain("10 + 2 OT"));
  await act(async () => button("Test Guard").click());
  await until(() => expect(text()).toContain("12 duties"));
  await until(() => expect(text()).toContain("missing"));
  expect(document.querySelector('a[href="tel:0000000000"]')).toBeTruthy();
  const saved = localStorage.getItem("radiant.quicksearch.v2")!;
  expect(saved).toContain("p1");
  expect(saved).not.toContain("Test Guard");

  const esc = () => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  close.mockClear();
  await esc();
  await until(() => expect(text()).toContain("10 + 2 OT")); // back on the site's people
  await esc();
  await until(() => expect(document.querySelector("#quick-search-window input[cmdk-input]")).toBeTruthy());
  expect(close).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLInputElement>("[cmdk-input]")!.value).toBe("test mill");
  await esc();
  expect(close).toHaveBeenCalledWith(false);
  await act(async () => root.unmount());
}, 20_000); // the window is loaded inside the test: slow on a busy computer
