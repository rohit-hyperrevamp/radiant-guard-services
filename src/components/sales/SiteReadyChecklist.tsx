import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle } from "lucide-react";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fmtDate } from "@/lib/crm";
import { fetchSiteReadiness, readyItems } from "@/lib/site-ready";

/**
 * "Get the site ready" after a deal is won: field officer, guards posted, payroll window — read live, nothing to tick.
 * `hideWhenReady` (client page): gone once everything is in place.
 */
export function SiteReadyChecklist({ leadId, unitId, hideWhenReady }: { leadId?: string; unitId?: string; hideWhenReady?: boolean }) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["crm", "site-ready", leadId ?? "", unitId ?? ""],
    queryFn: () => fetchSiteReadiness({ lead: leadId, unit: unitId }),
    enabled: session && !!(leadId || unitId),
    refetchOnWindowFocus: true,
    retry: false,
  });
  const sites = (q.data ?? []).map((s) => ({ s, items: readyItems(s) })).filter((x) => !hideWhenReady || x.items.some((i) => !i.done));
  if (!sites.length) return null;
  const left = sites.reduce((n, x) => n + x.items.filter((i) => !i.done).length, 0);
  return (
    <section data-panel className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Get the site ready</h2>
        <span className="text-xs text-muted-foreground">{left ? `${left} still to do` : "Everything is in place"}</span>
      </div>
      {sites.map(({ s, items }) => (
        <div key={s.unit_id} className="mt-3">
          {sites.length > 1 || leadId ? (
            <p className="text-xs text-muted-foreground">
              {s.code} · {s.name}{s.start_date ? ` · starts ${fmtDate(s.start_date)}` : ""}
            </p>
          ) : null}
          <ul className="mt-1 divide-y divide-border/60">
            {items.map((i) => (
              <li key={i.key} className="flex items-start gap-2.5 py-2 text-sm">
                {i.done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                <span className="w-28 shrink-0 font-medium">{i.label}</span>
                <span className="min-w-0 break-words text-muted-foreground">{i.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
