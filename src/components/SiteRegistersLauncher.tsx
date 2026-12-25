import { dateRangeLabel } from "@/lib/date-range-label";
import { useDeferredValue, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ClipboardList } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { matchesSearch } from "@/lib/search-match";
import { payrollRunIsProcessed } from "@/lib/statutory-heads";
import { Input } from "@/components/ui/input";

type SitePeriod = { runId: string; unitId: string; start: string; end: string; processed: boolean; name: string; code: string };

/**
 * One click to a site's monthly registers (muster roll, register of wages, wage slips, overtime,
 * fines, deductions, advances). Lists every site whose payroll period ends in the month; the
 * registers open on that site's payroll page, filled from its payroll and attendance.
 */
export function SiteRegistersLauncher({ ym }: { ym: string }) {
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const sites = useQuery({
    queryKey: ["site-registers-launcher", ym],
    staleTime: 60_000,
    queryFn: async (): Promise<SitePeriod[]> => {
      if (!(await supabaseSessionReady())) throw new Error("Log in to Radiant first");
      const [y, m] = ym.split("-").map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const runs = await fetchAllPages<{ id: string; unit_id: string; period_start: string; period_end: string; payroll_status: string | null }>((a, b) =>
        supabase.from("payroll_runs").select("id,unit_id,period_start,period_end,payroll_status").gte("period_end", `${ym}-01`).lte("period_end", `${ym}-${last}`).order("id").range(a, b),
      );
      const units = await fetchInChunks<{ id: string; name: string | null; code: string | null }>([...new Set(runs.map((r) => r.unit_id))], (ids, a, b) =>
        supabase.from("units").select("id,name,code").in("id", ids).order("id").range(a, b),
      );
      const byId = new Map(units.map((u) => [u.id, u]));
      return runs
        .filter((r) => byId.has(r.unit_id))
        .map((r) => ({
          runId: r.id,
          unitId: r.unit_id,
          start: r.period_start,
          end: r.period_end,
          processed: payrollRunIsProcessed(r.payroll_status),
          name: byId.get(r.unit_id)?.name ?? "",
          code: byId.get(r.unit_id)?.code ?? "",
        }))
        .sort((a, b) => Number(b.processed) - Number(a.processed) || a.name.localeCompare(b.name));
    },
  });
  const list = useMemo(() => (sites.data ?? []).filter((s) => matchesSearch(dq, [s.name, s.code])), [sites.data, dq]);

  return (
    <section className="relative mb-4 min-w-0 overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-6" aria-label="Monthly registers by site">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border">
            <ClipboardList className="h-4 w-4" />
          </span>
          <h2 className="text-lg font-normal leading-tight text-foreground">Monthly registers by site</h2>
        </div>
        {sites.data && <span className="rounded-full bg-secondary px-3.5 py-1.5 text-xs tabular-nums text-foreground">{sites.data.length.toLocaleString("en-IN")} sites</span>}
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">
        Muster roll, wages, wage slips, overtime, fines, deductions and advances — filled from the site's payroll and attendance. Processed payroll prints <b className="font-medium text-foreground">Final</b>, otherwise <b className="font-medium text-foreground">Draft</b>.
      </p>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search site name or code…" className="mt-3 h-10 w-full rounded-full text-xs sm:w-80" />
      <div className="mt-3 max-h-[320px] overflow-y-auto rounded-[var(--r-inner)] bg-secondary/60">
        {sites.isLoading ? (
          <p className="p-4 text-[12px] text-muted-foreground">Loading sites…</p>
        ) : sites.isError ? (
          <p className="p-4 text-[12px] text-destructive">Sites could not be loaded (needs Payroll view).</p>
        ) : list.length === 0 ? (
          <p className="p-4 text-[12px] text-muted-foreground">No payroll periods end in this month{dq ? " for that search" : ""}.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {list.slice(0, 200).map((s) => (
              <li key={s.runId} className="flex items-center gap-3 px-3 py-2.5 text-[12px] transition-colors hover:bg-secondary">
                <span className="min-w-0 flex-1 truncate" title={s.name}>
                  <span className="font-medium text-foreground">{s.name}</span> <span className="text-muted-foreground">{s.code}</span>
                </span>
                <span className="hidden text-muted-foreground sm:inline">{dateRangeLabel(s.start, s.end)}</span>
                <span className={s.processed ? "rounded-full bg-success/12 px-2 py-0.5 text-success" : "rounded-full bg-warning/15 px-2 py-0.5 text-warning"}>
                  {s.processed ? "Final" : "Draft"}
                </span>
                <Link
                  to="/admin/payroll/$unitId"
                  params={{ unitId: s.unitId }}
                  search={{ start: s.start, end: s.end, registers: 1 } as never}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-card py-1 pl-3 pr-1 text-[12px] text-foreground ring-1 ring-border transition hover:-translate-y-0.5"
                >
                  Registers <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary"><ArrowUpRight className="h-3 w-3" /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
