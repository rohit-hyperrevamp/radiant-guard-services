import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { WhyHint } from "@/components/WhyHint";
import { DutyCounter } from "@/components/attendance/EmployeeDutySheet";
import { buildDutySheets, type DutySheet } from "@/lib/employee-duty-sheet";
import { fetchDutyFeed, type DutyCode } from "@/lib/guard-duty-count";
import { getReference } from "@/lib/reference-data";

const EMPTY = new Map<string, DutySheet>();

/**
 * Month so far of every guard on this sheet who also works at another site. `stamp` = when this sheet's
 * attendance was last read, so a new mark refreshes it. A failed read shows nothing (never a wrong count).
 */
export function useGuardDutySheets(candidateIds: string[], start: string, end: string, stamp: number): Map<string, DutySheet> {
  const ids = useMemo(() => [...new Set(candidateIds)].sort(), [candidateIds]);
  const { data } = useQuery({
    queryKey: ["guard-duty-sheets", ids, start, end, stamp],
    enabled: ids.length > 0,
    staleTime: 60_000,
    placeholderData: (prev: Map<string, DutySheet> | undefined) => prev,
    queryFn: async () => {
      const [feed, codes] = await Promise.all([fetchDutyFeed(ids, end), getReference<DutyCode & { enabled?: boolean }>("attendanceCodes")]);
      const list = codes.filter((c) => c.enabled !== false);
      const out = new Map<string, DutySheet>();
      for (const id of ids) {
        const s = buildDutySheets(feed, id, list).find((x) => x.start === start && x.end === end);
        if (s && s.sites.length > 1) out.set(id, s);
      }
      return out;
    },
  });
  return data ?? EMPTY;
}

/** Beside a name on the client's sheet: the 26-counter (when the option is on) and a same-day warning. */
export function GuardDutyChip({ sheet }: { sheet: DutySheet | undefined }) {
  if (!sheet) return null;
  const d = sheet.doubleDays;
  return (
    <span className="inline-flex items-center gap-1 print:hidden">
      {sheet.together ? <DutyCounter regular={sheet.regular} base={sheet.base} overtime={sheet.overtime} /> : null}
      {d.length ? (
        <WhyHint why={{
          title: `On duty at two sites on ${d.length === 1 ? "the same day" : `${d.length} days`}`,
          why: d.map((x) => `${x.date.slice(8)}-${x.date.slice(5, 7)}: marked at ${x.sites.join(" and ")}.`),
          fix: "If he really did both duties, leave it. If one mark is wrong, correct it on that client's sheet.",
          tone: "stop",
        }} />
      ) : null}
    </span>
  );
}
