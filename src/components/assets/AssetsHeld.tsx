import { useQuery } from "@tanstack/react-query";
import { PackageOpen } from "lucide-react";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import {
  CONDITION_LABEL,
  daysHeld,
  fetchPersonAssetIssues,
  fmtIssueDate,
  issueState,
} from "@/lib/asset-issues";
import { rupee } from "@/lib/asset-finance";
import { cn } from "@/lib/utils";

/**
 * Read-only list of Asset Manager items issued to one person (`asset_issues`, read under
 * its own RLS). `exit` mode is the exit checklist: open issues show as "Not returned" —
 * nothing is written off; Asset Manager takes them back with "Mark returned".
 */
export function AssetsHeld({
  candidateId,
  mode = "view",
  className,
}: {
  candidateId: string;
  mode?: "view" | "exit";
  className?: string;
}) {
  const ready = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["asset-issues", "person", candidateId],
    enabled: ready && !!candidateId,
    staleTime: 30_000,
    queryFn: () => fetchPersonAssetIssues(candidateId),
  });
  const rows = q.data ?? [];
  const open = rows.filter((r) => !r.returned_on);
  const shown = mode === "exit" ? open : rows;
  // In the read-only record, hide the whole block when the person never held anything.
  if (mode === "view" && !q.isLoading && !q.isError && rows.length === 0) return null;

  return (
    <section className={cn("space-y-3 rounded-2xl border border-border bg-card p-4", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <PackageOpen className="h-4 w-4" />{" "}
          {mode === "exit" ? "Company items (Asset Manager)" : "Assets held"}
        </h3>
        {!q.isLoading && !q.isError && (
          <span
            className={cn(
              "rounded-full px-2.5 py-0.5 text-xs font-semibold",
              open.length > 0
                ? mode === "exit"
                  ? "bg-destructive/10 text-destructive"
                  : "bg-secondary text-foreground"
                : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            )}
          >
            {open.length > 0
              ? mode === "exit"
                ? `Not returned · ${open.length}`
                : `${open.length} with them`
              : "All returned"}
          </span>
        )}
      </div>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Checking…</p>
      ) : q.isError ? (
        <p className="text-sm text-muted-foreground">Could not check company items right now.</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No company item is issued to this person.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {shown.map((r) => {
            const st = issueState(r);
            return (
              <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {r.asset_name}
                    {r.serial_no ? (
                      <span className="font-normal text-muted-foreground"> · {r.serial_no}</span>
                    ) : null}
                  </div>
                  <div className="text-[12px] text-muted-foreground">
                    Issued {fmtIssueDate(r.issued_on)} (
                    {CONDITION_LABEL[r.condition_out] ?? r.condition_out})
                    {r.returned_on
                      ? ` · back ${fmtIssueDate(r.returned_on)} (${CONDITION_LABEL[r.condition_in ?? ""] ?? r.condition_in})`
                      : ` · ${daysHeld(r.issued_on, null)} days${r.expected_return ? ` · due ${fmtIssueDate(r.expected_return)}` : ""}`}
                    {r.recovery_amount ? ` · recover ${rupee(r.recovery_amount)}` : ""}
                  </div>
                  {r.return_note ? (
                    <div className="text-[12px] text-muted-foreground">{r.return_note}</div>
                  ) : null}
                </div>
                <IssueStatePill state={st} exit={mode === "exit"} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const PILL: Record<string, string> = {
  open: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  overdue: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  returned: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  lost: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  not_returned: "bg-destructive/10 text-destructive",
};
const PILL_LABEL: Record<string, string> = {
  open: "With them",
  overdue: "Overdue",
  returned: "Returned",
  lost: "Lost",
  not_returned: "Not returned",
};

export function IssueStatePill({ state, exit = false }: { state: string; exit?: boolean }) {
  const key = exit && (state === "open" || state === "overdue") ? "not_returned" : state;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium",
        PILL[key],
      )}
    >
      {PILL_LABEL[key] ?? key}
    </span>
  );
}
