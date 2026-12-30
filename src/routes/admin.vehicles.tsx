import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Car, CheckCircle2, Fuel, HandCoins, ShieldAlert, Wrench } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { CardGrid, DashCard, EmptyBlock, HeroBento, HeroGaugeCard, KpiTile, SignatureCard } from "@/components/ModuleDashKit";
import { SlitLanes } from "@/components/viz/Viz";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { fmtDate, useVehicleOptions } from "@/lib/vehicle-helpers";
import {
  EXPENSE_CATEGORY_LABEL,
  TRANSPORT,
  expiryState,
  fetchTransportSummary,
  fetchVehicleOverview,
  indiaToday,
  rupees,
  serviceDue,
  summarizeExpenses,
  type ExpenseRow,
} from "@/lib/transport";
import { fetchRecordCosts, markSameBills } from "@/lib/transport-costs";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/vehicles")({
  head: () => ({ meta: [
    { title: "Transport | Radiant Guard Services" },
    { name: "description", content: "Vehicles, drivers, trips, fuel & expenses, FASTag, insurance, PUC and service history." },
    { property: "og:title", content: "Transport | Radiant Guard Services" },
    { property: "og:description", content: "Vehicles, drivers, trips, fuel & expenses, FASTag, insurance, PUC and service history." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: TransportLayout,
});

function TransportLayout() {
  const location = useLocation();
  const isHub = location.pathname === "/admin/vehicles" || location.pathname === "/admin/vehicles/";
  return isHub ? <TransportOverview /> : <Outlet />;
}

function monthStart(today: string) {
  return `${today.slice(0, 7)}-01`;
}

function TransportOverview() {
  const navigate = useNavigate();
  const session = useHasSupabaseSession();
  const { canSub } = useCurrentPermissions();
  const today = indiaToday();
  const vehicles = useVehicleOptions();
  const summaryQ = useQuery({ queryKey: ["transport", "summary"], enabled: session, queryFn: fetchTransportSummary, refetchInterval: 120_000 });
  const overviewQ = useQuery({ queryKey: ["transport", "overview"], enabled: session, queryFn: fetchVehicleOverview });
  const canExpenses = canSub("vehicles", "expense_manager");
  const spendQ = useQuery({
    queryKey: ["transport", "spend-month", monthStart(today)],
    enabled: session && canExpenses,
    queryFn: async (): Promise<Array<ExpenseRow & { entry_date: string }>> => {
      const { data, error } = await supabase
        .from("vehicle_fuel_entries" as never)
        .select("id,entry_date,amount,status,payment_mode,expense_type,vehicle_id,submitted_by")
        .gte("entry_date", monthStart(today))
        .limit(5000);
      if (error) throw error;
      return (data as unknown as Array<ExpenseRow & { entry_date: string }>) ?? [];
    },
  });

  const vehicleName = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of vehicles.data ?? []) m.set(v.id, v.vehicle_number);
    return m;
  }, [vehicles.data]);

  const overview = overviewQ.data ?? [];
  const activeIds = new Set((vehicles.data ?? []).map((v) => v.id));
  const active = overview.filter((o) => activeIds.has(o.id));
  const roadReady = active.filter((o) => {
    const ins = expiryState(o.insurance_end, today).state;
    const puc = expiryState(o.puc_expiry, today).state;
    return (ins === "ok" || ins === "soon") && (puc === "ok" || puc === "soon");
  }).length;
  const service = active.map((o) => ({ o, due: serviceDue(o.latest_km, o.next_due_km, o.next_due_date, today) }));
  const serviceDueRows = service.filter((s) => s.due.state === "expired" || s.due.state === "soon");
  const noOdometer = active.filter((o) => o.latest_km == null).length;
  const summary = summaryQ.data;
  const may = { service: canSub("vehicles", "service_manager"), insurance: canSub("vehicles", "insurance_manager"), fastag: canSub("vehicles", "fastag_manager") };
  const costsQ = useQuery({
    queryKey: ["admin", "vehicle-expense-entries", "records", monthStart(today), today, may.service, may.insurance, may.fastag],
    enabled: canExpenses, queryFn: () => fetchRecordCosts(monthStart(today), today, may),
  });
  // Same rule as the Expenses page: everything counted once.
  const spend = useMemo(() => {
    const own = spendQ.data ?? [];
    const costs = markSameBills(costsQ.data ?? [], own.map((r) => ({ vehicle_id: r.vehicle_id ?? "", entry_date: r.entry_date ?? "", amount: Number(r.amount) || 0, expense_type: r.expense_type ?? "", status: r.status ?? "" })));
    return summarizeExpenses([...own, ...costs.filter((c) => !c.not_counted).map((c) => ({ ...c, status: "approved" }))]);
  }, [spendQ.data, costsQ.data]);
  const expiring = summary?.expiring ?? [];
  // Same rule as road-ready above: a vehicle in use with no insurance / PUC on
  // file is not road-ready, so it is listed too — not only expiring ones.
  const missingDocs = active.flatMap((o) =>
    ([
      { kind: "insurance", end: o.insurance_end, what: "Insurance", reason: "No insurance on file", to: "/admin/vehicles/insurances" },
      { kind: "puc", end: o.puc_expiry, what: "PUC", reason: "No PUC on file", to: "/admin/vehicles/pucs" },
    ] as const)
      .filter((d) => expiryState(d.end, today).state === "none")
      .map((d) => ({
        id: `missing-${d.kind}-${o.id}`,
        vehicle: vehicleName.get(o.id) ?? "Vehicle",
        what: d.what,
        when: d.reason,
        bad: true,
        to: d.to,
        // After already-ended documents, before ones still running.
        order: -0.5,
      })),
  );

  const attention = [
    ...missingDocs,
    ...expiring.map((e) => {
      const st = expiryState(e.end_date, today);
      return {
        id: `${e.kind}-${e.vehicle_id}`,
        vehicle: e.vehicle_number,
        what: e.kind === "insurance" ? "Insurance" : "PUC",
        when: st.days != null && st.days < 0 ? `Ended ${fmtDate(e.end_date)}` : `Ends ${fmtDate(e.end_date)}`,
        bad: st.state === "expired",
        to: e.kind === "insurance" ? "/admin/vehicles/insurances" : "/admin/vehicles/pucs",
        order: st.days ?? 0,
      };
    }),
    ...serviceDueRows.map(({ o, due }) => ({
      id: `svc-${o.id}`,
      vehicle: vehicleName.get(o.id) ?? "Vehicle",
      what: "Service",
      when: due.state === "expired"
        ? "Overdue"
        : due.kmLeft != null && due.kmLeft <= 1000 ? `In ${due.kmLeft.toLocaleString("en-IN")} km` : `By ${fmtDate(o.next_due_date)}`,
      bad: due.state === "expired",
      to: "/admin/vehicles/service-manager",
      order: due.state === "expired" ? -1 : due.daysLeft ?? 10,
    })),
  ].sort((a, b) => a.order - b.order);

  const loading = summaryQ.isLoading || overviewQ.isLoading;
  const categories = (["fuel", "fastag", "service", "insurance", "other"] as const).map((k, i) => ({
    label: EXPENSE_CATEGORY_LABEL[k],
    value: spend.byCategory[k],
    color: ["var(--accent)", "var(--accent-secondary)", "var(--warning)", "var(--success)", "var(--chart-3)"][i],
  }));

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title={TRANSPORT.module}
        description="Vehicles, drivers, trips and money in one place."
        crumbs={[{ label: TRANSPORT.module }]}
        primaryAction={canSub("vehicles", "trips", "edit") ? { label: "Book trip", icon: Car, onClick: () => void navigate({ to: "/admin/vehicles/trips" }) } : undefined}
      />

      <HeroBento
        hero={
          <HeroGaugeCard
            title="Road-ready vehicles"
            subtitle="Vehicles in use with valid insurance and PUC today"
            value={roadReady}
            max={Math.max(1, active.length)}
            gaugeLabel="Ready"
            caption={`${roadReady.toLocaleString("en-IN")} of ${active.length.toLocaleString("en-IN")} vehicles`}
            loading={loading}
            to="/admin/vehicles/inventory"
            facts={[
              { label: "Insurance / PUC due in 30 days", value: expiring.length.toLocaleString("en-IN"), tone: expiring.some((e) => expiryState(e.end_date, today).state === "expired") ? "bad" : expiring.length ? "warn" : "good", to: "/admin/vehicles/insurances" },
              { label: "Service due", value: serviceDueRows.length.toLocaleString("en-IN"), tone: serviceDueRows.length ? "warn" : undefined, to: "/admin/vehicles/service-manager" },
              { label: "No odometer reading yet", value: noOdometer.toLocaleString("en-IN"), tone: noOdometer ? "warn" : undefined, to: "/admin/vehicles/inventory" },
              { label: "FASTag recharges asked", value: (summary?.recharges_open ?? 0).toLocaleString("en-IN"), tone: summary?.recharges_open ? "warn" : undefined, to: "/admin/vehicles/fastags" },
            ]}
          />
        }
      >
        <KpiTile tone="ink" icon={Car} label={TRANSPORT.vehicles} sub={`${summary?.added.length ?? 0} added · ${summary?.removed.length ?? 0} removed in 30 days`}
          value={(summary?.active ?? active.length).toLocaleString("en-IN")} onClick={() => void navigate({ to: "/admin/vehicles/inventory" })} />
        <KpiTile tone="brand" icon={HandCoins} label="To review" sub={`${summary?.to_review.count ?? 0} driver expenses`}
          value={rupees(summary?.to_review.amount)} onClick={() => void navigate({ to: "/admin/vehicles/expense-manager", search: { status: "submitted" } as never })} />
        <KpiTile tone={summary?.owed.count ? "warn" : "plain"} icon={HandCoins} label="Owed to drivers" sub={`${summary?.owed.count ?? 0} approved, not paid back`}
          value={rupees(summary?.owed.amount)} onClick={() => void navigate({ to: "/admin/vehicles/expense-manager" })} />
        <KpiTile tone="plain" icon={Fuel} label="Spend this month" sub={canExpenses ? `${spend.count} entries` : "Needs Expenses access"}
          value={canExpenses ? rupees(spend.total) : "—"} onClick={() => void navigate({ to: "/admin/vehicles/expense-manager" })} />
      </HeroBento>

      <CardGrid>
        <DashCard title="Needs attention" subtitle="Missing or due insurance, PUC and service" icon={ShieldAlert}>
          {attention.length === 0 ? (
            <EmptyBlock icon={CheckCircle2}>{loading ? "Loading…" : "Nothing due in the next 30 days."}</EmptyBlock>
          ) : (
            <ul className="max-h-72 divide-y divide-border overflow-y-auto">
              {attention.map((r) => (
                <li key={r.id}>
                  <Link to={r.to} className="flex items-center justify-between gap-3 py-2.5 hover:underline">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className={cn("h-2 w-2 shrink-0 rounded-full", r.bad ? "bg-destructive" : "bg-warning")} />
                      <span className="truncate text-sm font-medium text-foreground">{r.vehicle}</span>
                      <span className="text-[12px] text-muted-foreground">{r.what}</span>
                    </span>
                    <span className={cn("shrink-0 text-[12px] font-medium", r.bad ? "text-destructive" : "text-warning")}>{r.when}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </DashCard>
        {canExpenses && (
          <SignatureCard
            title="Spend by type"
            subtitle={`This month · ${rupees(spend.total)}`}
            icon={Fuel}
            right={<OpenLink to="/admin/vehicles/expense-manager" />}
            empty={spend.total === 0 ? "No spend this month yet." : undefined}
            chart={<SlitLanes series={categories} />}
            legend={categories.map((r) => ({ ...r, display: `${rupees(r.value)} · ${spend.total > 0 ? Math.round((r.value / spend.total) * 100) : 0}%` }))}
            legendCols={2}
          />
        )}
        <DashCard title="Vehicles added and removed" subtitle="Last 30 days" icon={Wrench} right={<OpenLink to="/admin/vehicles/inventory" />}>
          {(summary?.added.length ?? 0) + (summary?.removed.length ?? 0) === 0 ? (
            <EmptyBlock icon={CheckCircle2}>{loading ? "Loading…" : "No change in the last 30 days."}</EmptyBlock>
          ) : (
            <ul className="max-h-72 divide-y divide-border overflow-y-auto">
              {[...(summary?.added ?? []).map((v) => ({ ...v, kind: "Added" })), ...(summary?.removed ?? []).map((v) => ({ ...v, kind: "Removed" }))]
                .sort((a, b) => b.at.localeCompare(a.at))
                .map((v) => (
                  <li key={`${v.kind}-${v.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="min-w-0 truncate"><b className="font-medium">{v.vehicle_number}</b>{v.name ? ` · ${v.name}` : ""}</span>
                    <span className={cn("shrink-0 text-[12px]", v.kind === "Removed" ? "text-destructive" : "text-success")}>{v.kind} {fmtDate(v.at)}</span>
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
