import { useCurrentPermissions } from "@/lib/rbac";
import { CardInfo } from "@/components/WhyHint";
import { MiniSegBar } from "@/components/charts/MiniViz";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

// ---------------------------------------------------------------------------
// Leadership / Super Admin dashboard: client contract portfolio at a glance.
// Mirrors the unified status vocabulary used on the Client Contracts page.
// Every tile deep-links back into that page with the filter pre-applied.
// ---------------------------------------------------------------------------

type PortfolioCounts = { active: number; renewals: number; inactive: number; expired: number; pending_approval: number };

/** Counted in the database with the Clients & Contracts page's own rule, so both always show the same figures. */
async function fetchContractPortfolio(): Promise<PortfolioCounts> {
  const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: PortfolioCounts | null; error: { message: string } | null }>)("contract_portfolio_counts");
  if (error || !data) throw new Error(error?.message ?? "Contract counts are not available.");
  return data;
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
  value: number | undefined;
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
        {value == null ? <span className="inline-block h-6 w-14 animate-pulse rounded-full bg-secondary align-middle motion-reduce:animate-none" aria-label="Loading" /> : value.toLocaleString("en-IN")}
      </div>
    </Link>
  );
}

export function ClientContractPortfolioCard() {
  // Renewals are a dashboard widget switch (dashboard::w_renewals) — off for teams that do not renew contracts.
  const showRenewals = useCurrentPermissions().canWidget("renewals");
  const ready = useHasSupabaseSession();
  const { data: counts } = useQuery({
    queryKey: ["admin", "contract-portfolio"],
    queryFn: fetchContractPortfolio,
    enabled: ready,
    staleTime: 60_000,
    gcTime: 30 * 60_000,
  });

  const to = "/admin/contracts/client-contracts";

  return (
    <div className="rounded-[var(--r-card)] bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.01em] text-foreground">Client Contracts<CardInfo k="contract_portfolio" /></h2>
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
          { value: counts?.active ?? 0, tone: "blue", label: "Active" },
          { value: counts?.pending_approval ?? 0, tone: "navy", label: "Pending approval" },
          { value: counts?.inactive ?? 0, tone: "amber", label: "Inactive" },
          { value: counts?.expired ?? 0, tone: "red", label: "Expired" },
        ]}
      />
      <div className={showRenewals ? "mt-3 grid grid-cols-2 gap-y-2 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-border" : "mt-3 grid grid-cols-2 gap-y-2 lg:grid-cols-4 lg:divide-x lg:divide-border"}>
        <ContractTile label="Active" value={counts?.active} tone="accent" to={to} search={{ status: "active", tab: "client" }} />
        {showRenewals && <ContractTile label="Agreement renewal ≤ 6m" value={counts?.renewals} tone="warning" to={to} search={{ renewals: true }} />}
        <ContractTile label="Inactive" value={counts?.inactive} tone="warning" to={to} search={{ status: "inactive" }} />
        <ContractTile label="Expired" value={counts?.expired} tone="destructive" to={to} search={{ status: "expired" }} />
        <ContractTile label="Pending approval" value={counts?.pending_approval} tone="warning" to={to} search={{ status: "pending_approval", tab: "prospect" }} />
      </div>
    </div>
  );
}
