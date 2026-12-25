import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Download } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { PayrollTabs } from "@/components/PayrollTabs";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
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

  const employeeCount = new Set(filtered.map((r) => r.candidate_id)).size;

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
            className="rounded-full"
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
        kpis={
          <>
            <PageStat
              label="Total employer outgo"
              value={fmtINR(total)}
              sub={`${filtered.length} contributions · ${employeeCount} employees`}
            />
            {/* Four tiles at most; the heads line below carries the largest eight. */}
            {(byHead.length > 3
              ? [...byHead.slice(0, 2), { name: "Other heads", amount: byHead.slice(2).reduce((t, h) => t + h.amount, 0) }]
              : byHead
            ).map((h) => (
              <PageStat key={h.name} label={h.name} value={fmtINR(h.amount)} />
            ))}
          </>
        }
      />

      <RegisterCard
        title="Employer contributions register"
        subtitle={`${employeeCount.toLocaleString("en-IN")} employees · ${byHead.length} heads`}
        tabs={
          <RegisterTabs
            label="Contribution frequency"
            value={freq}
            onChange={setFreq}
            items={["all", ...frequencies].map((f) => ({
              value: f,
              label: f === "all" ? "All" : FREQ_LABEL[f] ?? f,
              count: f === "all" ? rows.length : rows.filter((r) => r.frequency === f).length,
            }))}
          />
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search employee, client or contribution…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "contribution" : "contributions"}`}
      >
        {byHead.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-border px-5 py-3">
            {byHead.slice(0, 8).map((h) => (
              <span key={h.name} className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-1 text-xs">
                <span className="text-muted-foreground">{h.name}</span>
                <span className="font-medium tabular-nums">{fmtINR(h.amount)}</span>
              </span>
            ))}
          </div>
        )}
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Employee</th>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 font-medium">Contribution</th>
                <th className="px-5 py-3.5 font-medium">Frequency</th>
                <th className="px-5 py-3.5 font-medium">Period</th>
                <th className="px-5 py-3.5 text-right font-medium">Amount</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr><td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">Loading…</td></tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted-foreground">
                    No employer contributions yet. They are parked here the moment a payroll run is processed.
                  </td>
                </tr>
              ) : (
                pg.pageRows.map((r) => (
                  <tr key={r.id} className="hover:bg-secondary/70">
                    <td data-label="Employee" className="px-5 py-3">
                      <RegisterNameCell name={r.empName} secondary={r.empCode || "—"} />
                    </td>
                    <td data-label="Client" className="px-5 py-3 text-muted-foreground">{r.unitName}</td>
                    <td data-label="Contribution" className="px-5 py-3">{r.contribution_name}</td>
                    <td data-label="Frequency" className="px-5 py-3 text-muted-foreground">{FREQ_LABEL[r.frequency] ?? r.frequency}</td>
                    <td data-label="Period" className="px-5 py-3 text-muted-foreground">
                      {r.period_start && r.period_end ? `${r.period_start} → ${r.period_end}` : "—"}
                    </td>
                    <td data-label="Amount" className={cn("px-5 py-3 text-right font-semibold tabular-nums", Number(r.amount) < 0 && "text-destructive")}>
                      {fmtINR(Number(r.amount) || 0)}
                    </td>
                    <td data-label="Status" className="px-5 py-3">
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
                  <td className="px-5 py-3" colSpan={5}>Total</td>
                  <td className="px-5 py-3 text-right tabular-nums">{fmtINR(total)}</td>
                  <td className="px-5 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>
    </div>
  );
}

