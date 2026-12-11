import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Car, CheckCircle2, Fuel, HelpCircle, ShieldAlert, Wind } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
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
  return (
    <div>
      <PageHeader
        title="Vehicles"
        description="Overview of fleet, FastTag, insurance, PUC and service status."
        crumbs={[{ label: "Vehicles" }]}
        actions={<TourButton />}
        kpis={
          <>
            <div data-tour="stat-total">
              <PageStat
                hero="ink"
                label="Total vehicles"
                value={totalVehicles.toLocaleString("en-IN")}
                icon={Car}
                sub={`${serviceDueSoon.toLocaleString("en-IN")} service due soon`}
                onClick={() => void navigate({ to: "/admin/vehicles/inventory" })}
              />
            </div>
            <div data-tour="stat-fuel">
              <PageStat
                hero="brand"
                label="Fuel spend · month"
                value={`₹${Math.round(fuelSpend.total).toLocaleString("en-IN")}`}
                icon={Fuel}
                sub={`${fuelSpend.count} top-ups`}
                onClick={() => void navigate({ to: "/admin/vehicles/expense-manager" })}
              />
            </div>
            <div data-tour="stat-ins-renewal">
              <PageStat
                label="Insurance due ≤60d"
                value={(insExpired.length + insRenewal.length).toLocaleString("en-IN")}
                icon={ShieldAlert}
                tone={insExpired.length > 0 ? "destructive" : "warning"}
                sub={`${insExpired.length} expired · ${insRenewal.length} renewal`}
                onClick={() => void navigate({ to: "/admin/vehicles/insurances", search: { status: "due" } as never })}
              />
            </div>
            <div data-tour="stat-puc">
              <PageStat
                label="PUC due ≤60d"
                value={(pucExpiring.length + pucExpired.length).toLocaleString("en-IN")}
                icon={Wind}
                tone={pucExpired.length > 0 ? "destructive" : "warning"}
                sub={pucExpired.length > 0 ? `${pucExpired.length} already expired` : "None expired"}
                onClick={() => void navigate({ to: "/admin/vehicles/pucs", search: { status: "due" } as never })}
              />
            </div>
          </>
        }
      />

      {/* Fuel spend breakdown — this month */}
      <div data-tour="breakdown" className="grid gap-4 sm:grid-cols-2">
        <BreakdownCard
          title="Fuel spend by fuel type"
          total={fuelSpend.total}
          to="/admin/vehicles/expense-manager"
          rows={[
            { label: "Petrol", value: fuelSpend.byFuel.Petrol, color: "hsl(35 92% 55%)" },
            { label: "Diesel", value: fuelSpend.byFuel.Diesel, color: "hsl(220 70% 55%)" },
            { label: "CNG",    value: fuelSpend.byFuel.CNG,    color: "hsl(150 65% 45%)" },
          ]}
        />
        <BreakdownCard
          title="Fuel spend by payment"
          total={fuelSpend.total}
          to="/admin/vehicles/expense-manager"
          rows={[
            { label: "PetroCard", value: fuelSpend.byPay.PetroCard, color: "hsl(265 70% 60%)" },
            { label: "Cash",      value: fuelSpend.byPay.Cash,      color: "hsl(150 65% 45%)" },
            { label: "UPI",       value: fuelSpend.byPay.UPI,       color: "hsl(200 80% 55%)" },
            { label: "Other",     value: fuelSpend.byPay.Other,     color: "hsl(0 0% 60%)" },
          ]}
        />
      </div>

      {/* Fuel mix + due lists */}
      <div data-tour="due-lists" className="mt-4 grid items-start gap-4 lg:grid-cols-3">
        <section className="rounded-[22px] bg-card p-5">
          <h2 className="text-base font-medium text-foreground">Fleet by fuel type</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{totalVehicles.toLocaleString("en-IN")} vehicles</p>
          <div className="mt-4 space-y-3">
            {(["Petrol", "Diesel", "CNG", "Electric", "Other"] as const).map((k) => {
              const c = fuelStats[k] ?? 0;
              const pct = totalVehicles ? Math.round((c / totalVehicles) * 100) : 0;
              if (!c) return null;
              return (
                <div key={k}>
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-foreground">{k}</span>
                    <span className="tabular-nums text-muted-foreground">{c} · {pct}%</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
            {totalVehicles === 0 && <p className="text-sm text-muted-foreground">No vehicles yet.</p>}
          </div>
        </section>

        {/* Insurance list */}
        <DueListCard
          title="Insurance — expired & renewals"
          empty="No insurance items in next 60 days."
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

        {/* PUC list */}
        <DueListCard
          title="PUC — expired & expiring"
          empty="No PUC items in next 60 days."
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
      </div>

    </div>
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

function BreakdownCard({ title, total, rows, to }: {
  title: string; total: number; rows: { label: string; value: number; color: string }[]; to?: string;
}) {
  const body = (
    <section className={cn("rounded-[22px] bg-card p-5", to && "transition-colors hover:bg-secondary/40")}>
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-medium text-foreground">{title}</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">This month</p>
        </div>
        <div className="shrink-0 text-sm tabular-nums text-foreground">
          ₹{Math.round(total).toLocaleString("en-IN")}
        </div>
      </div>
      {total === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No spend this month yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.map((r) => {
            const pct = total > 0 ? Math.round((r.value / total) * 100) : 0;
            return (
              <li key={r.label}>
                <div className="flex items-center justify-between text-[13px]">
                  <span className="flex items-center gap-2 text-foreground">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.color }} />
                    {r.label}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    ₹{Math.round(r.value).toLocaleString("en-IN")} · {pct}%
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: r.color }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
  if (to) return <Link to={to} className="block">{body}</Link>;
  return body;
}


type DueRow = { id: string; vehicle: string; date: string; meta: string; status: "expired" | "due"; days: number };

function DueListCard({ title, rows, empty }: {
  title: string; rows: DueRow[]; empty: string;
}) {
  return (
    <section className="rounded-[22px] bg-card p-5">
      <h2 className="text-base font-medium text-foreground">{title}</h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">{rows.length === 0 ? "Next 60 days" : `${rows.length} in the next 60 days`}</p>
      {rows.length === 0 ? (
        <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          {empty}
        </div>
      ) : (
        <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto">
          {rows.slice(0, 12).map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-foreground">{r.vehicle}</div>
                {r.meta && <div className="truncate text-[12px] text-muted-foreground">{r.meta}</div>}
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[12px] tabular-nums text-foreground">{fmtDate(r.date)}</div>
                <div className={cn(
                  "text-[11px] font-medium",
                  r.status === "expired" ? "text-destructive" : "text-amber-600 dark:text-amber-400",
                )}>
                  {r.status === "expired" ? `Expired ${Math.abs(r.days)}d ago` : `In ${r.days}d`}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
