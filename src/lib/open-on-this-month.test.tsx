// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/use-register-periods", () => ({ PENDING_WINDOWS: new Map(), prefetchSavedPeriods: () => {}, SAVED_PERIODS_SCAN_THRESHOLD: 1 }));
vi.mock("@/lib/payroll-period", async (o) => ({ ...(await o<object>()), prefetchActiveContractWindows: () => {} }));
import { openOnThisMonth, usePayrollWindowSelection } from "./use-payroll-window-selection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** Opens the list and gives back the month it shows. */
function open() {
  const seen = { current: null as unknown };
  const List = () => {
    seen.current = usePayrollWindowSelection([], undefined, "attendance");
    return null;
  };
  act(() => createRoot(document.createElement("div")).render(<QueryClientProvider client={new QueryClient()}><List /></QueryClientProvider>));
  return seen;
}
const now = { year: new Date().getFullYear(), monthIdx: new Date().getMonth() };
beforeEach(() => sessionStorage.setItem("filters:attendance:anchor", JSON.stringify({ year: 2025, monthIdx: 9 })));

it("Back keeps the older month; the left panel opens the running month", () => {
  expect(open().current).toMatchObject({ year: 2025, monthIdx: 9 });
  openOnThisMonth("attendance");
  expect(open().current).toMatchObject(now);
});

it("works when the list is already open, and leaves other lists alone", () => {
  const result = open();
  act(() => openOnThisMonth("payroll"));
  expect(result.current).toMatchObject({ year: 2025, monthIdx: 9 });
  act(() => openOnThisMonth("attendance"));
  expect(result.current).toMatchObject(now);
});
