import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Car, CheckCircle2, Fuel, HelpCircle, ShieldAlert, Wallet, Wind } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { CardGrid, DashCard, EmptyBlock, HeroBento, HeroGaugeCard, KpiTile, ShareBar, SignatureCard } from "@/components/ModuleDashKit";
import { SlitLanes } from "@/components/viz/Viz";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { fmtDate } from "@/lib/vehicle-helpers";
import { serviceStatusFor } from "@/lib/vehicle-service";
import { cn } from "@/lib/utils";
import { VehicleTourProvider, useVehicleTour } from "@/components/VehicleTour";

export const Route = createFileRoute("/admin/vehicles")({
  head: () => ({ meta: [
    { title: "Fleet Overview | Radiant Guard Services" },
    { name: "description", content: "Vehicle inventory, trip assignments, FASTags, fuel expenses and fleet compliance." },
    { property: "og:title", content: "Fleet Overview | Radiant Guard Services" },
    { property: "og:description", content: "Vehicle inventory, trip assignments, FASTags, fuel expenses and fleet compliance." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: VehiclesLayout,
});


function VehiclesLayout() {
  const location = useLocation();
  const isHub = location.pathname === "/admin/vehicles" || location.pathname === "/admin/vehicles/";
  // The tour opens only from "Take Tour": mark it seen before the provider's first-visit
  // auto-start runs, so it never covers the tiles on load.
  useState(() => {
    try {
      if (typeof window !== "undefined") window.localStorage.setItem("vehicleTourSeen.v1", "1");
    } catch {
      /* storage unavailable: nothing to do */
    }
    return true;
  });
  return (
    <VehicleTourProvider>
      {isHub ? <VehiclesDashboard /> : <Outlet />}
    </VehicleTourProvider>
  );
}


type DashRow = Record<string, unknown>;

function VehiclesDashboard() {
  const navigate = useNavigate();
  const vehiclesQ = useQuery({
    queryKey: ["dashboard", "vehicles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vehicles" as never)
        .select("id,vehicle_number,fuel_type,enabled");
      if (error) throw error;
      return (data as unknown as DashRow[]) ?? [];
    },
  });
  const insurancesQ = useQuery({
    queryKey: ["dashboard", "insurances"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vehicle_insurances" as never)
        .select("id,vehicle_id,end_date,insurance_company,enabled");
      if (error) throw error;
      return (data as unknown as DashRow[]) ?? [];
    },
  });
  const pucsQ = useQuery({
    queryKey: ["dashboard", "pucs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vehicle_pucs" as never)
        .select("id,vehicle_id,expiry_date,enabled");
      if (error) throw error;
      return (data as unknown as DashRow[]) ?? [];
    },
  });
  const fuelQ = useQuery({
    queryKey: ["dashboard", "fuel-entries-mtd"],
    queryFn: async () => {
      const now = new Date();
      const since = new Date(now.getFullYear(), now.getMonth(), 1);
      const sinceIso = since.toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("vehicle_fuel_entries" as never)
        .select("id,fuel_type,amount,payment_mode,entry_date")
        .gte("entry_date", sinceIso);
      if (error) throw error;
      return (data as unknown as DashRow[]) ?? [];
    },
  });

  const vehicles = vehiclesQ.data ?? [];
  const insurances = insurancesQ.data ?? [];
  const pucs = pucsQ.data ?? [];
  const fuelEntries = fuelQ.data ?? [];

  const fuelSpend = useMemo(() => {
    let total = 0;
    const byFuel: Record<string, number> = { Petrol: 0, Diesel: 0, CNG: 0 };
    const byPay: Record<string, number> = { PetroCard: 0, Cash: 0, UPI: 0, Other: 0 };
    for (const e of fuelEntries) {
      const amt = Number(e.amount ?? 0);
      total += amt;
      const ft = String(e.fuel_type ?? "");
      if (ft in byFuel) byFuel[ft] += amt;
      const pm = String(e.payment_mode ?? "");
      if (pm in byPay) byPay[pm] += amt; else byPay.Other += amt;
    }
    return { total, byFuel, byPay, count: fuelEntries.length };
  }, [fuelEntries]);


  const fuelStats = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const v of vehicles) {
      const raw = String(v.fuel_type ?? "").trim().toLowerCase() || "unspecified";
      const key = raw === "petrol" ? "Petrol" : raw === "diesel" ? "Diesel" : raw === "cng" ? "CNG" : raw === "electric" || raw === "ev" ? "Electric" : "Other";
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [vehicles]);

  const vehMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of vehicles) m.set(String(v.id), String(v.vehicle_number ?? ""));
    return m;
  }, [vehicles]);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const in60 = new Date(today); in60.setDate(in60.getDate() + 60);

  const diffDays = (iso: string) => {
    const d = new Date(iso); d.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - today.getTime()) / 86400000);
  };

  const insExpired = insurances.filter((r) => r.end_date && diffDays(String(r.end_date)) < 0);
  const insRenewal = insurances.filter((r) => {
    if (!r.end_date) return false;
    const d = diffDays(String(r.end_date));
    return d >= 0 && d <= 60;
  });

  const pucExpired = pucs.filter((r) => r.expiry_date && diffDays(String(r.expiry_date)) < 0);
  const pucExpiring = pucs.filter((r) => {
    if (!r.expiry_date) return false;
    const d = diffDays(String(r.expiry_date));
    return d >= 0 && d <= 60;
  });

  const totalVehicles = vehicles.length;
  const serviceDueSoon = useMemo(
    () => vehicles.filter((v) => v.enabled !== false && serviceStatusFor(String(v.vehicle_number ?? "")).dueSoon).length,
    [vehicles],
  );

  // Fleet compliance: active vehicles holding a current insurance AND a current PUC (from the rows above).
  const compliance = useMemo(() => {
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const current = (iso: unknown) => {
      if (!iso) return false;
      const d = new Date(String(iso)); d.setHours(0, 0, 0, 0);
      return d.getTime() >= t0.getTime();
    };
    const insured = new Set(insurances.filter((r) => r.enabled !== false && current(r.end_date)).map((r) => String(r.vehicle_id)));
    const pucOk = new Set(pucs.filter((r) => r.enabled !== false && current(r.expiry_date)).map((r) => String(r.vehicle_id)));
    const active = vehicles.filter((v) => v.enabled !== false);
    let both = 0, noIns = 0, noPuc = 0;
    for (const v of active) {
      const id = String(v.id);
      const i = insured.has(id), p = pucOk.has(id);
      if (i && p) both++;
      if (!i) noIns++;
      if (!p) noPuc++;
    }
    return { active: active.length, both, noIns, noPuc };
  }, [vehicles, insurances, pucs]);

  const loading = vehiclesQ.isLoading || insurancesQ.isLoading || pucsQ.isLoading;
  const insDue = insExpired.length + insRenewal.length;
  const pucDue = pucExpiring.length + pucExpired.length;

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Vehicles"
        description="Overview of fleet, FastTag, insurance, PUC and service status."
        crumbs={[{ label: "Vehicles" }]}
        actions={<TourButton />}
      />

      <HeroBento
        hero={
          <HeroGaugeCard
            title="Fleet compliance"
            subtitle="Active vehicles with a valid insurance and a valid PUC today"
            value={compliance.both}
            max={Math.max(1, compliance.active)}
            gaugeLabel="Road-legal"
            caption={`${compliance.both.toLocaleString("en-IN")} of ${compliance.active.toLocaleString("en-IN")} vehicles`}
            loading={loading}
            to="/admin/vehicles/inventory"
            facts={[
              { label: "No valid insurance", value: compliance.noIns.toLocaleString("en-IN"), tone: compliance.noIns > 0 ? "bad" : "good", to: "/admin/vehicles/insurances" },
              { label: "No valid PUC", value: compliance.noPuc.toLocaleString("en-IN"), tone: compliance.noPuc > 0 ? "bad" : "good", to: "/admin/vehicles/pucs" },
              { label: "Service due soon", value: serviceDueSoon.toLocaleString("en-IN"), tone: serviceDueSoon > 0 ? "warn" : undefined, to: "/admin/vehicles/inventory" },
              { label: "Fuel top-ups · month", value: fuelSpend.count.toLocaleString("en-IN"), to: "/admin/vehicles/expense-manager" },
            ]}
          />
        }
      >
        <div data-tour="stat-total" className="flex w-full">
          <KpiTile
            tone="ink"
            icon={Car}
            label="Total vehicles"
            sub={`${serviceDueSoon.toLocaleString("en-IN")} service due soon`}
            value={totalVehicles.toLocaleString("en-IN")}
            onClick={() => void navigate({ to: "/admin/vehicles/inventory" })}
          />
        </div>
        <div data-tour="stat-fuel" className="flex w-full">
          <KpiTile
            tone="brand"
            icon={Fuel}
            label="Fuel spend · month"
            sub={`${fuelSpend.count} top-ups`}
            value={`₹${Math.round(fuelSpend.total).toLocaleString("en-IN")}`}
            onClick={() => void navigate({ to: "/admin/vehicles/expense-manager" })}
          />
        </div>
        <div data-tour="stat-ins-renewal" className="flex w-full">
          <KpiTile
            tone={insExpired.length > 0 ? "bad" : insRenewal.length > 0 ? "warn" : "plain"}
            icon={ShieldAlert}
            label="Insurance due ≤60d"
            sub={`${insExpired.length} expired · ${insRenewal.length} renewal`}
            value={insDue.toLocaleString("en-IN")}
            ring={{
              value: compliance.active - compliance.noIns,
              max: Math.max(1, compliance.active),
              tone: "auto",
              label: "Insured",
            }}
            onClick={() => void navigate({ to: "/admin/vehicles/insurances", search: { status: "due" } as never })}
          />
        </div>
        <div data-tour="stat-puc" className="flex w-full">
          <KpiTile
            tone={pucExpired.length > 0 ? "bad" : pucExpiring.length > 0 ? "warn" : "plain"}
            icon={Wind}
            label="PUC due ≤60d"
            sub={pucExpired.length > 0 ? `${pucExpired.length} already expired` : "None expired"}
            value={pucDue.toLocaleString("en-IN")}
            ring={{
              value: compliance.active - compliance.noPuc,
              max: Math.max(1, compliance.active),
              tone: "auto",
              label: "PUC valid",
            }}
            onClick={() => void navigate({ to: "/admin/vehicles/pucs", search: { status: "due" } as never })}
          />
        </div>
      </HeroBento>

      {/* Signature: slit lanes for this month's fuel spend and the fleet mix */}
      <div data-tour="breakdown">
        <CardGrid>
          {(() => {
            const rows = [
              { label: "Petrol", value: fuelSpend.byFuel.Petrol, color: "var(--warning)" },
              { label: "Diesel", value: fuelSpend.byFuel.Diesel, color: "var(--accent)" },
              { label: "CNG", value: fuelSpend.byFuel.CNG, color: "var(--success)" },
            ];
            return (
              <SignatureCard
                title="Fuel spend by fuel type"
                subtitle={`This month · ₹${Math.round(fuelSpend.total).toLocaleString("en-IN")}`}
                icon={Fuel}
                right={<OpenLink to="/admin/vehicles/expense-manager" />}
                empty={fuelSpend.total === 0 ? "No spend this month yet." : undefined}
                chart={<SlitLanes series={rows} />}
                legend={rows.map((r) => ({
                  ...r,
                  display: `₹${Math.round(r.value).toLocaleString("en-IN")} · ${fuelSpend.total > 0 ? Math.round((r.value / fuelSpend.total) * 100) : 0}%`,
                }))}
                legendCols={2}
              />
            );
          })()}
          <DashCard
            title="Fuel spend by payment"
            subtitle="Share of this month's spend"
            icon={Wallet}
            right={<OpenLink to="/admin/vehicles/expense-manager" />}
          >
            <ShareBar
              empty="No spend this month yet."
              rows={[
                { label: "PetroCard", value: fuelSpend.byPay.PetroCard, color: "var(--accent-secondary)" },
                { label: "Cash", value: fuelSpend.byPay.Cash, color: "var(--success)" },
                { label: "UPI", value: fuelSpend.byPay.UPI, color: "var(--accent)" },
                { label: "Other", value: fuelSpend.byPay.Other, color: "var(--chart-3)" },
              ]}
            />
            {fuelSpend.total > 0 && (
              <ul className="mt-4 divide-y divide-border">
                {(["PetroCard", "Cash", "UPI", "Other"] as const).map((k) => (
                  <li key={k} className="flex items-center justify-between py-2 text-[13px]">
                    <span className="text-foreground">{k}</span>
                    <span className="tabular-nums text-foreground">₹{Math.round(fuelSpend.byPay[k]).toLocaleString("en-IN")}</span>
                  </li>
                ))}
              </ul>
            )}
          </DashCard>
          {(() => {
            const rows = (["Petrol", "Diesel", "CNG", "Electric", "Other"] as const)
              .map((k) => ({ label: k, value: fuelStats[k] ?? 0 }))
              .filter((r) => r.value > 0);
            return (
              <SignatureCard
                title="Fleet by fuel type"
                subtitle={`${totalVehicles.toLocaleString("en-IN")} vehicles`}
                icon={Car}
                right={<OpenLink to="/admin/vehicles/inventory" />}
                empty={rows.length === 0 ? "No vehicles yet." : undefined}
                chart={<SlitLanes series={rows} />}
                legend={rows.map((r) => ({
                  ...r,
                  display: `${r.value.toLocaleString("en-IN")} · ${totalVehicles > 0 ? Math.round((r.value / totalVehicles) * 100) : 0}%`,
                }))}
              />
            );
          })()}
        </CardGrid>
      </div>
      {/* Lists at the bottom: documents expired or due in the next 60 days */}
      <div data-tour="due-lists">
        <CardGrid>
          <DueListCard
            title="Insurance — expired & renewals"
            empty="No insurance items in next 60 days."
            to="/admin/vehicles/insurances"
            rows={[
              ...insExpired.map((r) => ({
                id: String(r.id),
                vehicle: vehMap.get(String(r.vehicle_id)) ?? "—",
                date: String(r.end_date),
                meta: String(r.insurance_company ?? ""),
                status: "expired" as const,
                days: diffDays(String(r.end_date)),
              })),
              ...insRenewal.map((r) => ({
                id: String(r.id),
                vehicle: vehMap.get(String(r.vehicle_id)) ?? "—",
                date: String(r.end_date),
                meta: String(r.insurance_company ?? ""),
                status: "due" as const,
                days: diffDays(String(r.end_date)),
              })),
            ].sort((a, b) => a.days - b.days)}
          />
          <DueListCard
            title="PUC — expired & expiring"
            empty="No PUC items in next 60 days."
            to="/admin/vehicles/pucs"
            rows={[
              ...pucExpired.map((r) => ({
                id: String(r.id),
                vehicle: vehMap.get(String(r.vehicle_id)) ?? "—",
                date: String(r.expiry_date),
                meta: "",
                status: "expired" as const,
                days: diffDays(String(r.expiry_date)),
              })),
              ...pucExpiring.map((r) => ({
                id: String(r.id),
                vehicle: vehMap.get(String(r.vehicle_id)) ?? "—",
                date: String(r.expiry_date),
                meta: "",
                status: "due" as const,
                days: diffDays(String(r.expiry_date)),
              })),
            ].sort((a, b) => a.days - b.days)}
          />
        </CardGrid>
      </div>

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

function TourButton() {
  const { start } = useVehicleTour();
  return (
    <Button variant="outline" onClick={start} className="gap-2 rounded-full">
      <HelpCircle className="h-4 w-4" />
      Take Tour
    </Button>
  );
}

type DueRow = { id: string; vehicle: string; date: string; meta: string; status: "expired" | "due"; days: number };

function DueListCard({ title, rows, empty, to }: {
  title: string; rows: DueRow[]; empty: string; to?: string;
}) {
  const expired = rows.filter((r) => r.status === "expired").length;
  return (
    <DashCard
      title={title}
      subtitle={rows.length === 0 ? "Next 60 days" : `${rows.length} in the next 60 days${expired ? ` · ${expired} expired` : ""}`}
      right={to ? <OpenLink to={to} /> : undefined}
    >
      {rows.length === 0 ? (
        <EmptyBlock icon={CheckCircle2}>{empty}</EmptyBlock>
      ) : (
        <ul className="max-h-72 divide-y divide-border overflow-y-auto">
          {rows.slice(0, 12).map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", r.status === "expired" ? "bg-destructive" : "bg-warning")} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-foreground">{r.vehicle}</div>
                  {r.meta && <div className="truncate text-[12px] text-muted-foreground">{r.meta}</div>}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[12px] tabular-nums text-foreground">{fmtDate(r.date)}</div>
                <div className={cn(
                  "text-[11px] font-medium",
                  r.status === "expired" ? "text-destructive" : "text-warning",
                )}>
                  {r.status === "expired" ? `Expired ${Math.abs(r.days)}d ago` : `In ${r.days}d`}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </DashCard>
  );
}
