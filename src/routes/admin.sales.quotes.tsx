import { useDeferredValue, useMemo } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { fetchLeads, fetchQuotes, fmtDate, inr, QK, QUOTE_LABEL, QUOTE_TONE, type CrmQuote } from "@/lib/crm";
import { matchesSearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

type QStatus = CrmQuote["status"];
const STATUSES: QStatus[] = ["draft", "sent", "changes", "signed", "rejected"];

export const Route = createFileRoute("/admin/sales/quotes")({
  validateSearch: (s: Record<string, unknown>): { status?: QStatus } => ({
    status: STATUSES.includes(String(s.status) as QStatus) ? (s.status as QStatus) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Proposals — Radiant Sales" },
      { name: "description", content: "Every proposal sent to clients, with its version and the client's answer." },
      { property: "og:title", content: "Proposals — Radiant Sales" },
      { property: "og:description", content: "Every proposal sent to clients, with its version and the client's answer." },
    ],
  }),
  component: QuotesPage,
});

function QuotesPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/sales/quotes" });
  const session = useHasSupabaseSession();
  const [tab, setTab] = useSessionState<string>("admin.sales.quotes:tab", "all");
  const [q, setQ] = useSessionState("admin.sales.quotes:q", "");
  const dq = useDeferredValue(q);
  const quotesQ = useQuery({ queryKey: QK.quotes, queryFn: () => fetchQuotes(), enabled: session });
  const leadsQ = useQuery({ queryKey: QK.leads, queryFn: fetchLeads, enabled: session });
  const quotes = quotesQ.data ?? [];
  const leadById = useMemo(() => new Map((leadsQ.data ?? []).map((l) => [l.id, l])), [leadsQ.data]);
  const active = search.status ?? tab;
  const pick = (v: string) => { setTab(v); if (search.status) navigate({ search: {}, replace: true }); };
  const count = (s: QStatus) => quotes.filter((x) => x.status === s).length;
  const rows = quotes.filter((x) => {
    if (active !== "all" && x.status !== active) return false;
    const l = leadById.get(x.lead_id);
    return matchesSearch(dq, [x.quote_no, l?.company_name, l?.lead_code, l?.owner_name]);
  });
  const pg = usePagination(rows, 25);
  const sum = (s: QStatus) => quotes.filter((x) => x.status === s).reduce((t, x) => t + Number(x.total_monthly || 0), 0);

  return (
    <div>
      <PageHeader
        eyebrow="Sales & Marketing"
        title="Proposals"
        description="Every proposal, its version and what the client said."
        crumbs={[{ label: "Sales & Marketing" }, { label: "Proposals" }]}
        kpis={
          <>
            <PageStat label="Proposals" value={quotes.length} />
            <PageStat label="Waiting on client" value={count("sent")} sub={`${inr(sum("sent"))} / month`} onClick={() => pick("sent")} active={active === "sent"} />
            <PageStat label="Changes asked" value={count("changes")} tone="warning" onClick={() => pick("changes")} active={active === "changes"} />
            <PageStat label="Accepted" value={count("signed")} tone="success" sub={`${inr(sum("signed"))} / month`} onClick={() => pick("signed")} active={active === "signed"} />
          </>
        }
      />
      <RegisterCard
        title="Proposals"
        subtitle="Open one to continue the deal"
        tabs={
          <RegisterTabs label="Proposal status" value={active} onChange={pick} items={[
            { value: "all", label: "All", count: quotes.length },
            ...STATUSES.map((s) => ({ value: s, label: QUOTE_LABEL[s], count: count(s) })),
          ]} />
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search client or proposal no…" />}
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "proposal" : "proposals"}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 font-medium">Value / month</th>
                <th className="px-5 py-3.5 font-medium">Sent</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((x) => {
                const l = leadById.get(x.lead_id);
                const go = () => navigate({ to: "/admin/sales/prospects/$leadId", params: { leadId: x.lead_id } });
                return (
                  <tr key={x.id} className="cursor-pointer hover:bg-secondary/70" onClick={go}>
                    <td data-label="Client" className="px-5 py-3">
                      <RegisterNameCell name={l?.company_name ?? "—"} secondary={`${x.quote_no} · version ${x.version}${l?.owner_name ? ` · ${l.owner_name}` : ""}`} />
                    </td>
                    <td data-label="Status" className="px-5 py-3">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", QUOTE_TONE[x.status])}>{QUOTE_LABEL[x.status]}</span>
                    </td>
                    <td data-label="Value / month" className="px-5 py-3 tabular-nums">{inr(x.total_monthly)}</td>
                    <td data-label="Sent" className="px-5 py-3 text-xs">{x.sent_at ? fmtDate(x.sent_at) : "—"}</td>
                    <td data-label="Actions" data-col="actions" className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <RowActionsMenu actions={[{ label: "Open deal", icon: ExternalLink, onClick: go }]} />
                    </td>
                  </tr>
                );
              })}
              {!quotesQ.isLoading && rows.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-muted-foreground">No proposals here.</td></tr>}
              {quotesQ.isLoading && <tr><td colSpan={5} className="px-5 py-10 text-center text-muted-foreground">Loading…</td></tr>}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} label="proposals" />
      </RegisterCard>
    </div>
  );
}
