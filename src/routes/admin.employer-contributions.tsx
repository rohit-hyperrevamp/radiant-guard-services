import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Download, Search } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { PageHeader, PageInsights, PageStat } from "@/components/PageHeader";
import { InsightStrip } from "@/components/viz/InsightStrip";
import { PayrollTabs } from "@/components/PayrollTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import { useSessionState } from "@/lib/use-session-state";
import { fetchInChunks, uniqueRowsById } from "@/lib/supabase-batch";

export const Route = createFileRoute("/admin/employer-contributions")({
  head: () => ({
    meta: [
      { title: "Employer Contributions — Radiant Guard Payroll" },
      { name: "description", content: "Employer-side statutory and benefit contributions parked per payroll run." },
      { property: "og:title", content: "Employer Contributions — Radiant Guard Payroll" },
      { property: "og:description", content: "Employer-side statutory and benefit contributions parked per payroll run." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EmployerContributionsPage,
});

type Row = {
  id: string;
  candidate_id: string;
  unit_id: string | null;
  contribution_name: string;
  amount: number;
  frequency: string;
  period_start: string | null;
  period_end: string | null;
  contribution_date: string;
  status: string;
  notes: string;
  source_kind?: string | null;
};

const fmtINR = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

const PAGE = 1000;
/** Newest rows shown (the page's long-standing cap). */
const ROW_CAP = 5000;

const FREQ_LABEL: Record<string, string> = {
  monthly: "Monthly",
  annual: "Annual",
  half_yearly: "Half-yearly",
};

function EmployerContributionsPage() {
  const [q, setQ] = useSessionState("admin.employer-contributions:q", "");
  const [freq, setFreq] = useState<"all" | string>("all");

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["admin", "employer-contributions"],
    queryFn: async (): Promise<Row[]> => {
      await supabaseSessionReady();
      // The newest ROW_CAP rows. PostgREST returns at most 1,000 rows per
      // request (a bare .limit(5000) silently stopped at 1,000), so page it:
      // page 1 carries the count, the rest are requested together.
      const page = (from: number, to: number, count: boolean) =>
        supabase
          .from("employer_contributions" as never)
          .select(
            "id, candidate_id, unit_id, contribution_name, amount, frequency, period_start, period_end, contribution_date, status, notes, source_kind",
            count ? { count: "exact" } : undefined,
          )
          .order("contribution_date", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to);
      const first = await page(0, PAGE - 1, true);
      if (first.error) throw first.error;
      const out = [...((first.data ?? []) as unknown as Row[])];
      const total = Math.min(ROW_CAP, first.count ?? out.length);
      if (out.length < PAGE || total <= PAGE) return out;
      const rest = await Promise.all(
        Array.from({ length: Math.ceil(total / PAGE) - 1 }, (_, i) => page((i + 1) * PAGE, Math.min((i + 2) * PAGE, ROW_CAP) - 1, false)),
      );
      for (const r of rest) {
        if (r.error) throw r.error;
        out.push(...((r.data ?? []) as unknown as Row[]));
      }
      return uniqueRowsById(out);
    },
  });

  // Names only for the people / sites on screen (the full directory is ~29k
  // people — an unpaged read stopped at 1,000 and showed "—" past that).
  const candidateIds = useMemo(() => Array.from(new Set(rows.map((r) => r.candidate_id).filter(Boolean))).sort(), [rows]);
  const unitIds = useMemo(() => Array.from(new Set(rows.map((r) => r.unit_id).filter((u): u is string => !!u))).sort(), [rows]);

  const { data: people = new Map<string, { name: string; code: string }>() } = useQuery({
    queryKey: ["admin", "employer-contributions", "people", candidateIds.length, candidateIds[0] ?? "", candidateIds[candidateIds.length - 1] ?? ""],
    enabled: candidateIds.length > 0,
    queryFn: async () => {
      const data = await fetchInChunks<{ id: string; full_name: string | null; employee_code: string | null }>(candidateIds, (chunk, from, to) =>
        supabase.from("candidates").select("id, full_name, employee_code").in("id", chunk).order("id").range(from, to));
      return new Map(
        data.map((c) => [
          c.id as string,
          { name: (c.full_name as string) ?? "—", code: (c.employee_code as string) ?? "" },
        ]),
      );
    },
  });

  const { data: units = new Map<string, string>() } = useQuery({
    queryKey: ["admin", "employer-contributions", "units", unitIds.length, unitIds[0] ?? "", unitIds[unitIds.length - 1] ?? ""],
    enabled: unitIds.length > 0,
    queryFn: async () => {
      const data = await fetchInChunks<{ id: string; name: string | null; code: string | null }>(unitIds, (chunk, from, to) =>
        supabase.from("units").select("id, name, code").in("id", chunk).order("id").range(from, to));
      return new Map(data.map((u) => [u.id as string, (u.name as string) || (u.code as string) || "—"]));
    },
  });

  const enriched = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        empName: people.get(r.candidate_id)?.name ?? "—",
        empCode: people.get(r.candidate_id)?.code ?? "",
        unitName: r.unit_id ? units.get(r.unit_id) ?? "—" : "—",
      })),
    [rows, people, units],
  );

  const frequencies = useMemo(() => Array.from(new Set(rows.map((r) => r.frequency))), [rows]);

  const deferredQ = useDeferredValue(q);
  const filtered = useMemo(() => {
    const s = deferredQ.trim().toLowerCase();
    return enriched.filter((r) => {
      if (freq !== "all" && r.frequency !== freq) return false;
      if (!s) return true;
      return (
        matchesSearch(s, [r.empName, r.empCode, r.unitName, r.contribution_name])
      );
    });
  }, [enriched, deferredQ, freq]);

  const total = useMemo(() => filtered.reduce((s, r) => s + (Number(r.amount) || 0), 0), [filtered]);

  const pg = usePagination(filtered);

  const byHead = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of filtered) m.set(r.contribution_name, (m.get(r.contribution_name) ?? 0) + (Number(r.amount) || 0));
    return Array.from(m, ([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  }, [filtered]);

  return (
    <div className="page-shell">
      <PageHeader
        tabs={<PayrollTabs />}
        title="Employer Contributions"
        description="Employer-side contributions parked at payroll processing — monthly, half-yearly or annual."
        icon={Building2}
        crumbs={[{ label: "Payroll", to: "/admin/payroll" }, { label: "Employer Contributions" }]}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              downloadCsv(
                "employer-contributions",
                filtered.map((r) => ({
                  emp_id: r.empCode,
                  name: r.empName,
                  unit: r.unitName,
                  contribution: r.contribution_name,
                  amount: r.amount,
                  frequency: FREQ_LABEL[r.frequency] ?? r.frequency,
                  period: r.period_start && r.period_end ? `${r.period_start} → ${r.period_end}` : "",
                  processed_on: r.contribution_date,
                  status: r.status,
                })),
              )
            }
          >
            <Download className="mr-1.5 h-4 w-4" /> Export
          </Button>
        }
      />

      {/* Insight band: employer outgo split by its largest heads (payroll waves), then counts. */}
      <div className="mb-4 space-y-3">
        <PageInsights className="!mb-3">
          <PageStat label="Total employer outgo" value={fmtINR(total)} sub={`${filtered.length} contributions`} />
          {(byHead.length > 4
            ? [...byHead.slice(0, 3), { name: "Other heads", amount: byHead.slice(3).reduce((t, h) => t + h.amount, 0) }]
            : byHead
          ).map((h) => (
            <PageStat key={h.name} label={h.name} value={fmtINR(h.amount)} />
          ))}
        </PageInsights>
        <InsightStrip
          items={[
            { label: "Contributions", value: String(filtered.length) },
            { label: "Employees", value: String(new Set(filtered.map((r) => r.candidate_id)).size) },
            { label: "Heads", value: String(byHead.length) },
          ]}
        />
      </div>

      <div className="rounded-3xl border border-border/70 bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
          <div className="flex flex-wrap gap-2">
            {["all", ...frequencies].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFreq(f)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                  freq === f
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/60 bg-background text-muted-foreground hover:bg-muted",
                )}
              >
                {f === "all" ? "All" : FREQ_LABEL[f] ?? f}
              </button>
            ))}
          </div>
          <div className="relative w-full md:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search employee, client or contribution…"
              className="pl-9"
            />
          </div>
        </div>

        {byHead.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-border/60 px-4 py-3">
            {byHead.slice(0, 8).map((h) => (
              <span
                key={h.name}
                className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-background px-3 py-1 text-xs"
              >
                <span className="text-muted-foreground">{h.name}</span>
                <span className="font-semibold tabular-nums">{fmtINR(h.amount)}</span>
              </span>
            ))}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="ios-table min-w-[900px] table-auto text-sm whitespace-nowrap">
            <thead className="border-b border-border/60 bg-secondary/40">
              <tr className="text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
                <th className="px-4 py-3 font-medium">Emp ID</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Contribution</th>
                <th className="px-4 py-3 font-medium">Frequency</th>
                <th className="px-4 py-3 font-medium">Period</th>
                <th className="px-4 py-3 text-right font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {isLoading ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                    No employer contributions yet. They are parked here the moment a payroll run is processed.
                  </td>
                </tr>
              ) : (
                pg.pageRows.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3 font-mono text-xs">{r.empCode || "—"}</td>
                    <td className="px-4 py-3 font-medium">{r.empName}</td>
                    <td className="px-4 py-3 text-muted-foreground">{r.unitName}</td>
                    <td className="px-4 py-3">{r.contribution_name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{FREQ_LABEL[r.frequency] ?? r.frequency}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {r.period_start && r.period_end ? `${r.period_start} → ${r.period_end}` : "—"}
                    </td>
                    <td className={cn("px-4 py-3 text-right font-semibold tabular-nums", Number(r.amount) < 0 && "text-destructive")}>
                      {fmtINR(Number(r.amount) || 0)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot className="border-t border-border/60 bg-secondary/30 text-sm font-semibold">
                <tr>
                  <td className="px-4 py-3" colSpan={6}>Total</td>
                  <td className="px-4 py-3 text-right tabular-nums">{fmtINR(total)}</td>
                  <td className="px-4 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
          <DataPagination {...pg} />
        </div>
      </div>
    </div>
  );
}

