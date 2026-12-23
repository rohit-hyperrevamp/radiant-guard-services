import { useQuery } from "@tanstack/react-query";
import { Shirt } from "lucide-react";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { personHoldings, productName } from "@/lib/inventory-api";

/**
 * Exit checklist block: uniform / assets the person still holds. Pieces not
 * collected at exit stay recorded against him (nothing is written off), so HR
 * sees them here as "Not returned". Read through `inv_person_holdings`
 * (Employees view, Stock/Collections view, or the person himself).
 */
export function NotReturnedUniform({ candidateId }: { candidateId: string }) {
  const hasSession = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["inv", "person-holdings", candidateId],
    enabled: hasSession && !!candidateId,
    queryFn: () => personHoldings(candidateId),
  });
  const rows = q.data ?? [];
  const pieces = rows.reduce((n, r) => n + Number(r.qty || 0), 0);

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Shirt className="h-4 w-4" /> Uniform &amp; assets
        </h3>
        {!q.isLoading && !q.isError && (
          <span
            className={
              pieces > 0
                ? "rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive"
                : "rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
            }
          >
            {pieces > 0 ? `Not returned · ${pieces}` : "All returned"}
          </span>
        )}
      </div>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Checking…</p>
      ) : q.isError ? (
        <p className="text-sm text-muted-foreground">Could not check uniform right now.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is recorded with this person.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {rows.map((r) => (
            <li key={`${r.item_id}:${r.size_value}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">
                {productName(r.item_name, r.colour)}
                {r.size_value ? <span className="text-muted-foreground"> · {r.size_value}</span> : null}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="tabular-nums font-medium">× {Number(r.qty)}</span>
                <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">Not returned</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
