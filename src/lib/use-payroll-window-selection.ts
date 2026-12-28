import { useEffect, useMemo } from "react";
import { useSessionState } from "@/lib/use-session-state";
import { useQuery } from "@tanstack/react-query";
import {
  buildPayrollWindowOptions,
  fetchPayrollWindowsByUnit,
  payrollAnchorForDate,
  payrollPeriodForMonth,
  prefetchActiveContractWindows,
  shiftPayrollAnchor,
  type PayrollWindow,
} from "@/lib/payroll-period";
import { PENDING_WINDOWS, prefetchSavedPeriods, SAVED_PERIODS_SCAN_THRESHOLD } from "@/lib/use-register-periods";

const NO_WINDOWS: Map<string, PayrollWindow> = new Map();

const MONTH_RESET = "radiant:register-month-reset";
const thisMonth = () => ({ monthIdx: new Date().getMonth(), year: new Date().getFullYear() });

/** The left panel opens a list on the running month, not on an older month this tab last looked at (Back keeps it). */
export function openOnThisMonth(storageKey: string) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(`filters:${storageKey}:anchor`);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new CustomEvent(MONTH_RESET, { detail: storageKey }));
}

export function usePayrollWindowSelection(
  unitIds: string[],
  initial?: { window?: string; month?: number; year?: number },
  storageKey = "payroll-window",
) {
  const unitKey = Array.from(new Set(unitIds)).sort().join(",");
  const stableIds = useMemo(() => unitKey ? unitKey.split(",") : [], [unitKey]);
  const windowsQ = useQuery({
    queryKey: ["charter-payroll-windows-all", unitKey],
    enabled: stableIds.length > 0,
    queryFn: () => fetchPayrollWindowsByUnit(stableIds),
  });
  const options = useMemo(
    () => buildPayrollWindowOptions(stableIds, windowsQ.data ?? new Map()),
    [stableIds, windowsQ.data],
  );
  const [storedKey, setSelectedKey] = useSessionState<string>(`${storageKey}:window`, "all");
  const selectedKey = storedKey;
  const [storedAnchor, setAnchor] = useSessionState(`${storageKey}:anchor`, thisMonth);
  const anchor = storedAnchor;
  // Already on the list when the left panel is pressed: the page stays mounted, so it is told here.
  useEffect(() => {
    const reset = (e: Event) => {
      if ((e as CustomEvent<string>).detail === storageKey) setAnchor(thisMonth());
    };
    window.addEventListener(MONTH_RESET, reset);
    return () => window.removeEventListener(MONTH_RESET, reset);
  }, [storageKey, setAnchor]);
  // While the unit roster is still loading, start the reads that do not need
  // unit ids (many-units contract windows, the month's saved sheet dates) so
  // they run in parallel with the roster RPC instead of after it.
  const rosterPending = stableIds.length === 0;
  useEffect(() => {
    if (!rosterPending) return;
    prefetchActiveContractWindows();
    prefetchSavedPeriods(anchor.year, anchor.monthIdx);
  }, [rosterPending, anchor.year, anchor.monthIdx]);
  // With the roster already on the device (dashboard, a second visit) the saved sheet dates
  // still load beside the windows, not after them.
  const windowsLoading = windowsQ.isLoading && stableIds.length > SAVED_PERIODS_SCAN_THRESHOLD;
  useEffect(() => {
    if (windowsLoading) prefetchSavedPeriods(anchor.year, anchor.monthIdx);
  }, [windowsLoading, anchor.year, anchor.monthIdx]);
  // Links that carry window/month/year in the URL win once, on arrival.
  useEffect(() => {
    if (initial?.window) setSelectedKey(initial.window);
    if (initial?.month != null && initial?.year != null) setAnchor({ monthIdx: initial.month, year: initial.year });
  }, [initial?.window, initial?.month, initial?.year]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!windowsQ.isSuccess || !options.length || selectedKey === "all" || options.some((option) => option.key === selectedKey)) return;
    const today = new Date();
    const containing = options
      .map((option) => {
        const nextAnchor = payrollAnchorForDate(option, today);
        const period = payrollPeriodForMonth(nextAnchor.year, nextAnchor.monthIdx, option, today);
        return { option, anchor: nextAnchor, period };
      })
      .filter(({ period }) => period.start <= period.mtdEnd && period.mtdEnd <= period.end)
      .sort((a, b) => a.period.end.localeCompare(b.period.end));
    const chosen = containing[0] ?? {
      option: options[0],
      anchor: payrollAnchorForDate(options[0], today),
    };
    setSelectedKey(chosen.option.key);
    if (initial?.month == null || initial?.year == null) setAnchor(chosen.anchor);
  }, [initial?.month, initial?.year, options, selectedKey, windowsQ.isSuccess]);

  const selectWindow = (key: string) => {
    setSelectedKey(key);
  };
  const shiftCycle = (delta: number) => setAnchor((current) => shiftPayrollAnchor(current.year, current.monthIdx, delta));
  const setPeriod = (year: number, monthIdx: number) => setAnchor({ year, monthIdx });
  const selectedWindow = options.find((option) => option.key === selectedKey);
  const unitIdsForWindow = useMemo(() => {
    if (selectedKey === "all") return new Set(stableIds);
    if (!selectedWindow) return new Set<string>();
    return new Set(stableIds.filter((id) => {
      const window = windowsQ.data?.get(id) ?? { windowStartDay: 1, windowEndDay: 31 };
      return `${window.windowStartDay}-${window.windowEndDay}` === selectedWindow.key;
    }));
  }, [selectedKey, selectedWindow, stableIds, windowsQ.data]);

  return {
    ...anchor,
    options,
    selectedKey: selectedKey === "all" ? "all" : (selectedWindow?.key ?? "all"),
    selectedWindow,
    windowsByUnit: (windowsQ.data
      ?? (stableIds.length > 0 && !windowsQ.isError ? PENDING_WINDOWS : NO_WINDOWS)) as Map<string, PayrollWindow>,
    unitIdsForWindow,
    isLoading: windowsQ.isLoading,
    selectWindow,
    shiftCycle,
    setPeriod,
  };
}