import { useCurrentPermissions } from "@/lib/rbac";
import { MiniSegBar } from "@/components/charts/MiniViz";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { fetchAllPages } from "@/lib/supabase-batch";

// ---------------------------------------------------------------------------
// Leadership / Super Admin dashboard: client contract portfolio at a glance.
// Mirrors the unified status vocabulary used on the Client Contracts page.
// Every tile deep-links back into that page with the filter pre-applied.
// ---------------------------------------------------------------------------

type UnifiedStatus = "active" | "inactive" | "expired" | "pending_approval" | "lost";

type Row = {
  recordType: "prospect" | "client";
  status: UnifiedStatus;
  isRenewal: boolean;
};

function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map((n) => parseInt(n, 10));
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

async function fetchContractPortfolio(): Promise<Row[]> {
  // Every contract, paged — a single read stops at 1,000 rows and undercounted the portfolio.
  const data = await fetchAllPages<Record<string, unknown>>((from, to) =>
    supabase
      .from("client_contracts" as never)
      .select("id,record_type,status,approval_status,prospect_stage,expiry_date,end_date,unit_id")
      .order("id")
      .range(from, to) as never,
  );
  // Expiry follows the client agreement (contract_due_dates — same rule as the dashboard and the register).
  const { data: dues } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: { unit_id: string; due_date: string | null; no_expiry: boolean }[] | null }>)("contract_due_dates");
  const dueByUnit = new Map((dues ?? []).filter((d) => d.due_date || d.no_expiry).map((d) => [d.unit_id, d.no_expiry && !d.due_date ? "" : String(d.due_date)]));

  const today = new Date().toISOString().slice(0, 10);
  const renewalTo = addMonthsISO(today, 6);

  return ((data as unknown as Record<string, unknown>[]) ?? []).map((c) => {
    const recordType = (String(c.record_type ?? "prospect") === "client" ? "client" : "prospect") as
      | "prospect"
      | "client";
    const rawStatus = String(c.status ?? "inactive");
    const approval = String(c.approval_status ?? "pending");
    const stage = String(c.prospect_stage ?? "new");

    let status: UnifiedStatus;
    if (stage === "lost") status = "lost";
    else if (recordType === "prospect" && approval === "pending") status = "pending_approval";
    else if (recordType === "prospect" && approval === "rejected") status = "inactive";
    else if (rawStatus === "expired") status = "expired";
    else if (rawStatus === "active") status = "active";
    else status = "inactive";

    const unitId = String(c.unit_id ?? "");
    const due = dueByUnit.has(unitId) ? dueByUnit.get(unitId)! : String(c.end_date ?? "") || String(c.expiry_date ?? "");
    const isRenewal =
      recordType === "client" && rawStatus === "active" && !!due && due >= today && due <= renewalTo;

    return { recordType, status, isRenewal };
  });
}

type Tone = "neutral" | "accent" | "warning" | "destructive";

function ContractTile({
  label,
  value,
  tone = "neutral",
  to,
  search,
}: {
  label: string;
  value: number;
  tone?: Tone;
  to: string;
  search: Record<string, unknown>;
}) {
  return (
    <Link
      to={to}
      search={search}
      className={cn(
        "block min-w-0 rounded-2xl px-4 py-3 transition-colors hover:bg-secondary",
      )}
    >
      <div className="flex items-center gap-2 truncate text-[13px] text-muted-foreground">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            tone === "accent" && "bg-accent",
            tone === "warning" && "bg-warning",
            tone === "destructive" && "bg-destructive",
            tone === "neutral" && "bg-muted-foreground/50",
          )}
        />
        {label}
      </div>
      <div
        className={cn(
          "display-num mt-2 text-[28px] leading-none text-foreground",
        )}
      >
        {value}
      </div>
    </Link>
  );
}

export function ClientContractPortfolioCard() {
  // Renewals are a dashboard widget switch (dashboard::w_renewals) — off for teams that do not renew contracts.
  const showRenewals = useCurrentPermissions().canWidget("renewals");
  const { data: rows = [] } = useQuery({
    queryKey: ["admin", "contract-portfolio"],
    queryFn: fetchContractPortfolio,
    // Portfolio counts change rarely; reuse them across dashboard visits.
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });

  const counts = useMemo(() => {
    const c = {
      prospects: 0,
      active: 0,
      renewals: 0,
      inactive: 0,
      expired: 0,
      pending_approval: 0,
      lost: 0,
    };
    for (const r of rows) {
      if (r.recordType === "prospect") c.prospects++;
      if (r.isRenewal) c.renewals++;
      if (r.status === "active") c.active++;
      else if (r.status === "inactive") c.inactive++;
      else if (r.status === "expired") c.expired++;
      else if (r.status === "pending_approval") c.pending_approval++;
      else if (r.status === "lost") c.lost++;
    }
    return c;
  }, [rows]);

  const to = "/admin/contracts/client-contracts";

  return (
    <div className="rounded-[var(--r-card)] bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.01em] text-foreground">Client Contracts</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Portfolio health. Tap a figure to open the register filtered.
          </p>
        </div>
        <Link
          to={to}
          search={{}}
          className="inline-flex h-10 items-center rounded-full px-4 text-[13px] font-medium text-foreground ring-1 ring-border transition hover:bg-secondary"
        >
          Open contracts
        </Link>
      </div>

      <MiniSegBar
        className="mt-5 h-3"
        parts={[
          { value: counts.active, tone: "blue", label: "Active" },
          { value: counts.pending_approval, tone: "navy", label: "Pending approval" },
          { value: counts.inactive, tone: "amber", label: "Inactive" },
          { value: counts.expired, tone: "red", label: "Expired" },
        ]}
      />
      <div className={showRenewals ? "mt-3 grid grid-cols-2 gap-y-2 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-border" : "mt-3 grid grid-cols-2 gap-y-2 lg:grid-cols-4 lg:divide-x lg:divide-border"}>
        <ContractTile label="Active" value={counts.active} tone="accent" to={to} search={{ status: "active", tab: "client" }} />
        {showRenewals && <ContractTile label="Agreement renewal ≤ 6m" value={counts.renewals} tone="warning" to={to} search={{ renewals: true }} />}
        <ContractTile label="Inactive" value={counts.inactive} tone="warning" to={to} search={{ status: "inactive" }} />
        <ContractTile label="Expired" value={counts.expired} tone="destructive" to={to} search={{ status: "expired" }} />
        <ContractTile label="Pending approval" value={counts.pending_approval} tone="warning" to={to} search={{ status: "pending_approval", tab: "prospect" }} />
      </div>
    </div>
  );
}
