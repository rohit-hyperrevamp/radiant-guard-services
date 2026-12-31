import { useQuery } from "@tanstack/react-query";
import { FileClock } from "lucide-react";
import { formatDate } from "@/lib/format";
import { fetchRechecks, RECHECK_QK, RECHECK_TEXT } from "@/lib/onboarding-followups";
import { cn } from "@/lib/utils";

/** People whose Aadhaar or new bank account is still to be checked, with the reason. Hidden when there are none. */
export function RechecksCard({ candidateId, title = "Aadhaar and bank to check again" }: { candidateId?: string; title?: string }) {
  const q = useQuery({ queryKey: [...RECHECK_QK, candidateId ?? "all"], queryFn: () => fetchRechecks(candidateId), staleTime: 60_000, retry: false });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <section aria-label={title} className="rounded-[var(--r-card)] border border-amber-500/40 bg-amber-500/10 p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold"><FileClock className="h-5 w-5 text-amber-600" /> {title} <span className="ml-auto text-sm tabular-nums">{rows.length}</span></h2>
      <ul className="mt-2 max-h-72 divide-y divide-border/60 overflow-y-auto">
        {rows.map((r) => (
          <li key={`${r.candidate_id}-${r.kind}`} className="py-2.5 text-sm">
            {!candidateId && <p className="break-words font-medium">{r.full_name}{r.code ? ` · ${r.code}` : ""}</p>}
            <p className="break-words">{RECHECK_TEXT[r.kind]}: {r.reason}</p>
            <p className={cn("text-xs", r.overdue ? "font-semibold text-destructive" : "text-muted-foreground")}>{r.overdue ? "Was due" : "Due"} {formatDate(r.due)}{!candidateId && r.site ? ` · ${r.site}` : ""}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
