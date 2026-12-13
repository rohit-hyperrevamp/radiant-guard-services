import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Home,
  Receipt,
  CalendarClock,
  CheckCircle2,
  MapPin,
  Building2,
  Wallet,
  TrendingUp,
  ArrowRight,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { BarList, CardGrid, DashCard, EmptyBlock, HeroBento, HeroGaugeCard, KpiTile, SignatureCard } from "@/components/ModuleDashKit";
import { PillBars } from "@/components/viz/Viz";
import { supabase } from "@/integrations/supabase/client";
import { fmtDate } from "@/lib/vehicle-helpers";
import { indiaDate } from "@/lib/work-location";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { daysBetween, financialYearLabel, financialYearStart, loanState, monthStart, propertyLabel } from "@/lib/asset-finance";

export const Route = createFileRoute("/admin/assets")({
  component: AssetsLayout,
});

function AssetsLayout() {
  const location = useLocation();
  const isHub = location.pathname === "/admin/assets" || location.pathname === "/admin/assets/";
  return isHub ? <AssetsDashboard /> : <Outlet />;
}

type Row = Record<string, unknown>;

function AssetsDashboard() {
  const navigate = useNavigate();
  const ready = useHasSupabaseSession();
  // India calendar dates: new Date(y, m, 1).toISOString() is the previous day in IST,
  // which used to pull the last day of the previous month into "this month".
  const todayStr = indiaDate();
  const fyStart = financialYearStart(todayStr);
  const fyLabel = financialYearLabel(fyStart);
  const assetsQ = useQuery({
    queryKey: ["dashboard", "assets"],
    enabled: ready,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("properties" as never)
        .select(
          "id,house_number,name,city,state,configuration,carpet_area_sqft,purchase_value,current_value,enabled",
        )
        .limit(2000);
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });
  const loansQ = useQuery({
    queryKey: ["dashboard", "property_loans"],
    enabled: ready,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("property_loans" as never)
        .select(
          "id,property_id,lender_name,sanctioned_amount,outstanding_amount,emi_amount,interest_rate,start_date,end_date,status,enabled",
        )
        .limit(5000);
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });
  const expensesQ = useQuery({
    queryKey: ["dashboard", "property_expenses-mtd", todayStr],
    enabled: ready,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("property_expenses" as never)
        .select("id,property_id,category,amount,expense_date")
        .eq("enabled", true)
        .gte("expense_date", monthStart(todayStr))
        .lte("expense_date", todayStr)
        .limit(20000);
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });
  const expensesYtdQ = useQuery({
    queryKey: ["dashboard", "property_expenses-fy", fyStart],
    enabled: ready,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("property_expenses" as never)
        .select("amount,expense_date")
        .eq("enabled", true)
        .gte("expense_date", fyStart)
        .lte("expense_date", todayStr)
        .limit(50000);
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });

  const assets = assetsQ.data ?? [];
  const loans = loansQ.data ?? [];
  const expenses = expensesQ.data ?? [];
  const ytdExpenses = expensesYtdQ.data ?? [];

  const diffDays = (iso: string) => daysBetween(todayStr, iso.slice(0, 10));

  const assetMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of assets) m.set(String(a.id), propertyLabel({ house_number: String(a.house_number ?? ""), name: String(a.name ?? "") }));
    return m;
  }, [assets]);

  const activeAssets = assets.filter((a) => a.enabled !== false);
  const totalPortfolioValue = activeAssets.reduce(
    (s, a) => s + Number(a.current_value ?? a.purchase_value ?? 0),
    0,
  );
  const totalCarpet = activeAssets.reduce((s, a) => s + Number(a.carpet_area_sqft ?? 0), 0);

  const loanStateOf = (l: Row) =>
    loanState(
      {
        sanctioned_amount: l.sanctioned_amount == null ? null : Number(l.sanctioned_amount),
        outstanding_amount: l.outstanding_amount == null ? null : Number(l.outstanding_amount),
        end_date: (l.end_date as string | null) ?? null,
        status: String(l.status ?? "active"),
        enabled: l.enabled !== false,
      },
      todayStr,
    );
  // Running = active and not closed/default/off (closing soon and past-end-date still count).
  const activeLoans = loans.filter((l) => ["active", "closing", "overdue"].includes(loanStateOf(l)));
  const overdueLoans = activeLoans.filter((l) => loanStateOf(l) === "overdue");
  const totalSanctioned = activeLoans.reduce((s, l) => s + Number(l.sanctioned_amount ?? 0), 0);
  const totalOutstanding = activeLoans.reduce((s, l) => s + Number(l.outstanding_amount ?? 0), 0);
  const totalEmi = activeLoans.reduce((s, l) => s + Number(l.emi_amount ?? 0), 0);
  const avgInterest = activeLoans.length
    ? activeLoans.reduce((s, l) => s + Number(l.interest_rate ?? 0), 0) / activeLoans.length
    : 0;

  const closingSoon = activeLoans.filter((l) => loanStateOf(l) === "closing");

  const expenseTotal = expenses.reduce((s, e) => s + Number(e.amount ?? 0), 0);
  const expenseYtdTotal = ytdExpenses.reduce((s, e) => s + Number(e.amount ?? 0), 0);
  const expenseByCat = useMemo(() => {
    const m: Record<string, number> = {};
    for (const e of expenses) {
      const k = String(e.category ?? "Other");
      m[k] = (m[k] ?? 0) + Number(e.amount ?? 0);
    }
    return m;
  }, [expenses]);

  const cityMix = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of assets) {
      const k = String(a.city ?? "Unknown") || "Unknown";
      m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  }, [assets]);

  const configMix = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of assets) {
      const k = String(a.configuration ?? "Other") || "Other";
      m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  }, [assets]);

  const topSpendByProperty = useMemo(() => {
    const m: Record<string, number> = {};
    for (const e of expenses) {
      const k = String(e.property_id ?? "");
      m[k] = (m[k] ?? 0) + Number(e.amount ?? 0);
    }
    return Object.entries(m)
      .map(([id, v]) => ({ id, label: assetMap.get(id) ?? "—", value: v }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
  }, [expenses, assetMap]);

  const repaid = Math.max(0, totalSanctioned - totalOutstanding);
  const loading = assetsQ.isLoading || loansQ.isLoading;
  const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  const closingSorted = closingSoon
    .slice()
    .sort((a, b) => diffDays(String(a.end_date)) - diffDays(String(b.end_date)));

  const expenseRows = Object.entries(expenseByCat)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ label: k, value: v, display: rupee(v) }));
  const cityRows = Object.entries(cityMix)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ label: k, value: v }));

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Assets"
        description="Immovable assets owned by the company — properties, loans and expenses at a glance."
        crumbs={[{ label: "Assets" }]}
      />

      <HeroBento
        hero={
          <HeroGaugeCard
            title="Loans repaid"
            subtitle="Share of sanctioned amount already repaid on active property loans"
            value={repaid}
            max={Math.max(1, totalSanctioned)}
            tone="brand"
            gaugeLabel={`${activeLoans.length} active loan${activeLoans.length === 1 ? "" : "s"}`}
            caption={`${rupee(repaid)} of ${rupee(totalSanctioned)}`}
            loading={loading}
            to="/admin/assets/loan-manager"
            facts={[
              { label: "Outstanding", value: rupee(totalOutstanding), tone: totalOutstanding > 0 ? "warn" : undefined, to: "/admin/assets/loan-manager" },
              { label: "EMI / month", value: rupee(totalEmi), to: "/admin/assets/loan-manager" },
              { label: overdueLoans.length ? "Past end date" : "Closing ≤90 days", value: (overdueLoans.length || closingSoon.length).toLocaleString("en-IN"), tone: overdueLoans.length ? "warn" : undefined, to: "/admin/assets/loan-manager" },
              { label: "Avg interest", value: `${avgInterest.toFixed(2)}%` },
            ]}
          />
        }
      >
        <KpiTile
          tone="ink"
          icon={Home}
          label="Properties"
          sub={`${activeAssets.length} active · ${Math.round(totalCarpet).toLocaleString("en-IN")} sqft`}
          value={assets.length.toLocaleString("en-IN")}
          onClick={() => void navigate({ to: "/admin/assets/inventory" })}
        />
        <KpiTile
          tone="brand"
          icon={TrendingUp}
          label="Portfolio value"
          sub="Current / purchase value"
          value={rupee(totalPortfolioValue)}
          onClick={() => void navigate({ to: "/admin/assets/inventory" })}
        />
        <KpiTile
          icon={Wallet}
          tone={totalOutstanding > 0 ? "warn" : "plain"}
          label="Loan outstanding"
          sub={`${activeLoans.length} active · ${avgInterest.toFixed(2)}% avg`}
          value={rupee(totalOutstanding)}
          ring={
            totalPortfolioValue > 0
              ? { value: totalOutstanding, max: totalPortfolioValue, tone: "auto", invert: true, label: "Of value" }
              : undefined
          }
          onClick={() => void navigate({ to: "/admin/assets/loan-manager" })}
        />
        <KpiTile
          icon={Receipt}
          label="Expenses · month"
          sub={`${expenses.length} entries · ${fyLabel} ${rupee(expenseYtdTotal)}`}
          value={rupee(expenseTotal)}
          ring={expenseYtdTotal > 0 ? { value: expenseTotal, max: expenseYtdTotal, label: `Of ${fyLabel}` } : undefined}
          onClick={() => void navigate({ to: "/admin/assets/expense-manager" })}
        />
      </HeroBento>

      {/* Signature: pill columns for this month's expense mix and the property mix by city */}
      <CardGrid>
        <SignatureCard
          title="Expense mix · this month"
          subtitle={rupee(expenseTotal)}
          icon={Receipt}
          right={<OpenLink to="/admin/assets/expense-manager" />}
          empty={expenseRows.length === 0 ? "No expenses recorded this month." : undefined}
          chart={<PillBars series={expenseRows.slice(0, 6)} height={150} />}
          legend={expenseRows.slice(0, 6)}
        />
        <SignatureCard
          title="Property mix by city"
          subtitle={`${assets.length} properties`}
          icon={MapPin}
          empty={cityRows.length === 0 ? "No properties yet." : undefined}
          chart={<PillBars series={cityRows.slice(0, 6)} height={150} />}
          legend={cityRows.slice(0, 6)}
        />
        <DashCard title="Property mix by configuration" subtitle={`${assets.length} properties`} icon={Building2}>
          <BarList
            total={assets.length}
            empty="No properties yet."
            rows={Object.entries(configMix)
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => ({ label: k, value: v }))}
          />
        </DashCard>
      </CardGrid>

      {/* Lists at the bottom */}
      <CardGrid>
        <DashCard
          title="Top properties by spend · this month"
          subtitle="Five highest"
          icon={Home}
          right={<OpenLink to="/admin/assets/expense-manager" />}
        >
          <BarList
            total={expenseTotal}
            empty="No spend recorded against properties yet."
            rows={topSpendByProperty.map((r) => ({ label: r.label, value: r.value, display: rupee(r.value) }))}
          />
        </DashCard>
        <DashCard
          title="Loans closing in 90 days"
          subtitle={closingSoon.length ? `${closingSoon.length} loan${closingSoon.length === 1 ? "" : "s"}` : "Next 90 days"}
          icon={CalendarClock}
        >
          {closingSorted.length === 0 ? (
            <EmptyBlock icon={CheckCircle2}>No loans closing in the next 90 days.</EmptyBlock>
          ) : (
            <ul className="max-h-72 divide-y divide-border overflow-y-auto">
              {closingSorted.map((l) => (
                <li key={String(l.id)} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">
                      {assetMap.get(String(l.property_id)) ?? "—"}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{String(l.lender_name ?? "")}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-xs font-medium text-foreground">{fmtDate(String(l.end_date))}</div>
                    <div className="text-[11px] font-semibold text-warning">In {diffDays(String(l.end_date))}d</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DashCard>
      </CardGrid>
    </div>
  );
}

function OpenLink({ to }: { to: string }) {
  return (
    <Link to={to} className="inline-flex shrink-0 items-center gap-1 text-[13px] text-accent hover:underline">
      Open <ArrowRight className="h-3.5 w-3.5" />
    </Link>
  );
}
