import { queryOptions } from "@tanstack/react-query";
import { getReference } from "@/lib/reference-data";
import { fetchDutyFeed, type DutyCode } from "@/lib/guard-duty-count";
import { buildDutySheets } from "@/lib/employee-duty-sheet";

export type SheetCode = DutyCode & { label?: string | null; color?: string | null; enabled?: boolean };

/** One person's month over all sites ("YYYY-MM"): the combined sheet and the search window's person card share it. */
export const employeeDutySheetQuery = (candidateId: string, month: string) => queryOptions({
  queryKey: ["employee-duty-sheet", candidateId, month],
  staleTime: 30_000,
  refetchOnWindowFocus: true,
  queryFn: async () => {
    const [feed, codes] = await Promise.all([fetchDutyFeed([candidateId], `${month}-01`), getReference<SheetCode>("attendanceCodes")]);
    return { sheets: buildDutySheets(feed, candidateId, codes.filter((c) => c.enabled !== false)), codes };
  },
});
/** The database refuses people who do not work at any of the viewer's sites. */
export const dutiesDenied = (e: unknown) => /not allowed/i.test(e instanceof Error ? e.message : "");
