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
} from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { supabase } from "@/integrations/supabase/client";
import { fmtDate } from "@/lib/vehicle-helpers";
import { cn } from "@/lib/utils";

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
  const assetsQ = useQuery({
    queryKey: ["dashboard", "assets"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("properties" as never)
        .select(
          "id,house_number,city,state,configuration,carpet_area_sqft,purchase_value,current_value,enabled",
        );
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });
  const loansQ = useQuery({
    queryKey: ["dashboard", "property_loans"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("property_loans" as never)
        .select(
          "id,property_id,lender_name,sanctioned_amount,outstanding_amount,emi_amount,interest_rate,end_date,status,enabled",
        );
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });
  const expensesQ = useQuery({
    queryKey: ["dashboard", "property_expenses-mtd"],
    queryFn: async () => {
      const now = new Date();
      const since = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("property_expenses" as never)
        .select("id,property_id,category,amount,expense_date")
        .gte("expense_date", since);
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });
  const expensesYtdQ = useQuery({
    queryKey: ["dashboard", "property_expenses-ytd"],
    queryFn: async () => {
      const now = new Date();
      const since = new Date(now.getFullYear(), 0, 1).toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("property_expenses" as never)
        .select("amount,expense_date")
        .gte("expense_date", since);
      if (error) throw error;
      return (data as unknown as Row[]) ?? [];
    },
  });

  const assets = assetsQ.data ?? [];
  const loans = loansQ.data ?? [];
  const expenses = expensesQ.data ?? [];
  const ytdExpenses = expensesYtdQ.data ?? [];

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = (iso: string) => {
    const d = new Date(iso);
    d.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - today.getTime()) / 86400000);
  };

  const assetMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of assets) m.set(String(a.id), String(a.house_number ?? ""));
    return m;
  }, [assets]);

  const activeAssets = assets.filter((a) => a.enabled !== false);
  const totalPortfolioValue = assets.reduce(
    (s, a) => s + Number(a.current_value ?? a.purchase_value ?? 0),
    0,
  );
  const totalCarpet = assets.reduce((s, a) => s + Number(a.carpet_area_sqft ?? 0), 0);

  const activeLoans = loans.filter(
    (l) => l.enabled !== false && String(l.status ?? "active") === "active",
  );
  const totalSanctioned = activeLoans.reduce((s, l) => s + Number(l.sanctioned_amount ?? 0), 0);
  const totalOutstanding = activeLoans.reduce((s, l) => s + Number(l.outstanding_amount ?? 0), 0);
  const totalEmi = activeLoans.reduce((s, l) => s + Number(l.emi_amount ?? 0), 0);
  const avgInterest = activeLoans.length
    ? activeLoans.reduce((s, l) => s + Number(l.interest_rate ?? 0), 0) / activeLoans.length
    : 0;

  const closingSoon = activeLoans.filter((l) => {
    if (!l.end_date) return false;
    const d = diffDays(String(l.end_date));
    return d >= 0 && d <= 90;
  });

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

  return (
    <div>
      <PageHeader
        title="Assets"
        description="Immovable assets owned by the company — properties, loans and expenses at a glance."
        crumbs={[{ label: "Assets" }]}
        kpis={
          <>
            <PageStat
              label="Properties"
              value={assets.length.toLocaleString("en-IN")}
              icon={Home}
              sub={`${activeAssets.length} active · ${Math.round(totalCarpet).toLocaleString("en-IN")} sqft`}
              onClick={() => void navigate({ to: "/admin/assets/inventory" })}
            />
            <PageStat
              label="Portfolio value"
              value={`₹${Math.round(totalPortfolioValue).toLocaleString("en-IN")}`}
              icon={TrendingUp}
              sub="Current / purchase value"
              onClick={() => void navigate({ to: "/admin/assets/inventory" })}
            />
            <PageStat
              label="Loan outstanding"
              value={`₹${Math.round(totalOutstanding).toLocaleString("en-IN")}`}
              icon={Wallet}
              tone="warning"
              sub={`${activeLoans.length} active · EMI ₹${Math.round(totalEmi).toLocaleString("en-IN")}/mo · ${avgInterest.toFixed(2)}% avg`}
              onClick={() => void navigate({ to: "/admin/assets/loan-manager" })}
            />
            <PageStat
              label="Expenses · month"
              value={`₹${Math.round(expenseTotal).toLocaleString("en-IN")}`}
              icon={Receipt}
              sub={`${expenses.length} entries · YTD ₹${Math.round(expenseYtdTotal).toLocaleString("en-IN")}`}
              onClick={() => void navigate({ to: "/admin/assets/expense-manager" })}
            />
          </>
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <BreakdownCard
          title="Expense mix · this month"
          icon={Receipt}
          total={expenseTotal}
          rows={Object.entries(expenseByCat)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v], i) => ({ label: k, value: v, color: PALETTE[i % PALETTE.length] }))}
          empty="No expenses recorded this month."
          to="/admin/assets/expense-manager"
        />
        <BreakdownCard
          title="Top properties by spend · this month"
          icon={Home}
          total={expenseTotal}
          rows={topSpendByProperty.map((r, i) => ({
            label: r.label,
            value: r.value,
            color: PALETTE[i % PALETTE.length],
          }))}
          empty="No spend recorded against properties yet."
          to="/admin/assets/expense-manager"
        />
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-3">
        <MixCard
          title="Property mix by city"
          icon={MapPin}
          rows={Object.entries(cityMix).sort((a, b) => b[1] - a[1])}
          total={assets.length}
          empty="No properties yet."
        />
        <MixCard
          title="Property mix by configuration"
          icon={Building2}
          rows={Object.entries(configMix).sort((a, b) => b[1] - a[1])}
          total={assets.length}
          empty="No properties yet."
        />
        <section className="rounded-[22px] bg-card p-5">
          <h2 className="flex items-center gap-2 text-base font-medium text-foreground">
            <CalendarClock className="h-4 w-4 text-accent" />
            Loans closing in 90 days
          </h2>
          <div className="mt-2 max-h-72 overflow-y-auto">
            {closingSoon.length === 0 ? (
              <div className="flex items-center gap-2 py-1 text-sm text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                No loans closing in the next 90 days.
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {closingSoon
                  .slice()
                  .sort((a, b) => diffDays(String(a.end_date)) - diffDays(String(b.end_date)))
                  .map((l) => (
                    <li
                      key={String(l.id)}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-foreground">
                          {assetMap.get(String(l.property_id)) ?? "—"}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {String(l.lender_name ?? "")}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs font-medium">{fmtDate(String(l.end_date))}</div>
                        <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          In {diffDays(String(l.end_date))}d
                        </div>
                      </div>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

const PALETTE = [
  "hsl(220 70% 55%)",
  "hsl(265 70% 60%)",
  "hsl(150 65% 45%)",
  "hsl(35 92% 55%)",
  "hsl(200 80% 55%)",
  "hsl(0 70% 60%)",
  "hsl(180 60% 45%)",
];

function BreakdownCard({
  title,
  icon: Icon,
  total,
  rows,
  empty,
  to,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  total: number;
  rows: { label: string; value: number; color: string }[];
  empty: string;
  to?: string;
}) {
  const body = (
    <div
      className={cn(
        "rounded-[22px] bg-card p-5",
        to && "transition-colors hover:bg-secondary/40",
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-2 text-base font-medium text-foreground">
          <Icon className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate">{title}</span>
        </h2>
        <div className="shrink-0 text-sm tabular-nums text-foreground">
          ₹{Math.round(total).toLocaleString("en-IN")}
        </div>
      </div>
      <ul className={rows.length === 0 ? "mt-2" : "mt-4 space-y-3"}>
        {rows.length === 0 && <li className="text-sm text-muted-foreground">{empty}</li>}
        {rows.map((r) => {
          const pct = total > 0 ? Math.round((r.value / total) * 100) : 0;
          return (
            <li key={r.label}>
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.color }} />
                  {r.label}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  ₹{Math.round(r.value).toLocaleString("en-IN")} · {pct}%
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, background: r.color }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
  if (to) return <Link to={to} className="block">{body}</Link>;
  return body;
}

function MixCard({
  title,
  icon: Icon,
  rows,
  total,
  empty,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  rows: [string, number][];
  total: number;
  empty: string;
}) {
  return (
    <section className="rounded-[22px] bg-card p-5">
      <h2 className="flex items-center gap-2 text-base font-medium text-foreground">
        <Icon className="h-4 w-4 shrink-0 text-accent" />
        {title}
      </h2>
      <div className={rows.length === 0 ? "mt-2" : "mt-4 space-y-3"}>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{empty}</p>}
        {rows.map(([k, v]) => {
          const pct = total ? Math.round((v / total) * 100) : 0;
          return (
            <div key={k}>
              <div className="flex items-center justify-between text-xs">
                <span className="text-foreground">{k}</span>
                <span className="text-muted-foreground">
                  {v} · {pct}%
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
