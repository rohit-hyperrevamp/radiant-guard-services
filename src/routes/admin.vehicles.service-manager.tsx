import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pencil, Wrench } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { downloadCsv } from "@/lib/csv-export";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ADVANCE_ALERT_KM, serviceStatusFor } from "@/lib/vehicle-service";
import { useSessionState } from "@/lib/use-session-state";
import { logActivity } from "@/lib/activity-log";


export const Route = createFileRoute("/admin/vehicles/service-manager")({
  component: ServiceManagerPage,
});


type VehicleRow = {
  id: string;
  vehicle_number: string;
  name: string;
  fuel_type: string;
  enabled: boolean;
  service_interval_km: number | null;
  owner: string;
  type: string;
  brand: string;
  make: string;
  year: number | null;
  color: string;
  engine_number: string;
  chassis_number: string;
  registration_date: string | null;
};
function ServiceManagerPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useSessionState("admin.vehicles.service-manager:search", "");
  const [fuelFilter, setFuelFilter] = useSessionState<string>("admin.vehicles.service-manager:fuelFilter", "all");
  const [statusFilter, setStatusFilter] = useSessionState<string>("admin.vehicles.service-manager:statusFilter", "all");
  const [editing, setEditing] = useState<VehicleRow | null>(null);

  const { data, isLoading } = useQuery({

    queryKey: ["admin", "vehicles", "service-manager"],
    queryFn: async (): Promise<VehicleRow[]> => {
      const { data, error } = await supabase
        .from("vehicles" as never)
        .select("id,vehicle_number,name,fuel_type,enabled,service_interval_km,owner,type,brand,make,year,color,engine_number,chassis_number,registration_date")
        .order("vehicle_number", { ascending: true });
      if (error) throw error;
      return (data as unknown as VehicleRow[]) ?? [];
    },
  });

  const fuelOptions = useMemo(() => {
    const set = new Set<string>();
    for (const v of data ?? []) if (v.fuel_type) set.add(v.fuel_type);
    return Array.from(set).sort();
  }, [data]);

  const { base, rows } = useMemo(() => {
    const list = (data ?? []).filter((v) => v.enabled !== false);
    const q = search.trim().toLowerCase();
    const filtered = list.filter((v) => {
      if (fuelFilter !== "all" && (v.fuel_type || "") !== fuelFilter) return false;
      if (!q) return true;
      return [v.vehicle_number, v.name, v.fuel_type].some((x) =>
        String(x ?? "").toLowerCase().includes(q),
      );
    });
    const withStatus = filtered.map((v) => {
      const status = serviceStatusFor(v.vehicle_number, v.service_interval_km);
      return { v, ...status };
    });
    return {
      base: withStatus,
      rows: withStatus.filter((r) => {
        if (statusFilter === "due") return r.dueSoon;
        if (statusFilter === "ok") return !r.dueSoon;
        return true;
      }),
    };
  }, [data, search, fuelFilter, statusFilter]);

  const dueSoonCount = rows.filter((r) => r.dueSoon).length;
  const baseDue = base.filter((r) => r.dueSoon).length;
  const totalVehicles = (data ?? []).length;

  return (
    <div>
      <PageHeader
        title="Service Manager"
        description="Auto-tracked service schedule based on each vehicle's own service interval and current running."
        crumbs={[{ label: "Vehicles", to: "/admin/vehicles" }, { label: "Service Manager" }]}
        actions={
          <Button
            variant="outline"
            className="rounded-full"
            onClick={() =>
              downloadCsv(
                "vehicle-service-due.csv",
                rows.map((r) => ({
                  vehicle: r.v.vehicle_number,
                  fuel_type: r.v.fuel_type,
                  service_interval_km: r.interval,
                  current_km: r.currentKm,
                  service_due_km: r.dueKm,
                  km_to_service: r.kmToService,
                  status: r.dueSoon ? "due-soon" : "ok",
                })),
              )
            }
          >
            <Download className="mr-2 h-4 w-4" />
            Export
          </Button>
        }
        kpis={
          <>
            <PageStat label="Total vehicles" value={totalVehicles.toLocaleString("en-IN")} icon={Wrench} />
            <PageStat label="In service tracking" value={rows.length.toLocaleString("en-IN")} />
            <PageStat label={`Due within ${ADVANCE_ALERT_KM.toLocaleString()} km`} value={dueSoonCount.toLocaleString("en-IN")} tone="warning" onClick={() => setStatusFilter("due")} active={statusFilter === "due"} />
          </>
        }
      />

      <RegisterCard
        title="Service schedule"
        subtitle={`Vehicles within ${ADVANCE_ALERT_KM.toLocaleString()} km of the next service are flagged · interval is set per vehicle on Vehicle Inventory`}
        tabs={
          <RegisterTabs
            label="Service status"
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { value: "all", label: "All", count: base.length },
              { value: "due", label: "Due soon", count: baseDue },
              { value: "ok", label: "OK", count: base.length - baseDue },
            ]}
          />
        }
        filters={
          <Select value={fuelFilter} onValueChange={setFuelFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-40"><SelectValue placeholder="All fuels" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All fuels</SelectItem>
              {fuelOptions.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={search} onChange={setSearch} placeholder="Search by vehicle…" />}
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "vehicle" : "vehicles"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <th className="px-4 py-3 font-medium">Vehicle</th>
                <th className="px-4 py-3 text-right font-medium">Interval</th>
                <th className="px-4 py-3 text-right font-medium">Current</th>
                <th className="px-4 py-3 text-right font-medium">Due at</th>
                <th className="px-4 py-3 text-right font-medium">Km left</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.v.id} className="border-t border-border transition-colors hover:bg-secondary/60">
                  <td data-label="Vehicle" className="px-4 py-3">
                    <RegisterNameCell name={r.v.vehicle_number} secondary={[r.v.name, r.v.fuel_type].filter(Boolean).join(" · ") || undefined} avatarText={r.v.name || r.v.vehicle_number} />
                  </td>
                  <td data-label="Interval" className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{r.interval.toLocaleString()} km</td>
                  <td data-label="Current" className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{r.currentKm.toLocaleString()} km</td>
                  <td data-label="Due at" className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{r.dueKm.toLocaleString()} km</td>
                  <td data-label="Km left" className={cn("px-4 py-3 text-right whitespace-nowrap tabular-nums", r.dueSoon ? "text-amber-600 dark:text-amber-400" : undefined)}>{r.kmToService.toLocaleString()}</td>
                  <td data-label="Status" className="px-4 py-3">
                    {r.dueSoon ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[12px] text-amber-700 dark:text-amber-300">
                        <Wrench className="h-3 w-3" /> Due soon
                      </span>
                    ) : (
                      <span className="inline-flex rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[12px] text-emerald-700 dark:text-emerald-400">OK</span>
                    )}
                  </td>
                  <td data-label="Actions" data-col="actions" className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <RecordViewButton record={r} title="Service details" onEdit={() => setEditing(r.v)} />
                      <RowActionsMenu actions={[{ label: "Edit service interval", icon: Pencil, onClick: () => setEditing(r.v) }]} />
                    </div>
                  </td>
                </tr>
              ))}
              {(isLoading || rows.length === 0) && (
                <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{isLoading ? "Loading…" : "No vehicles found."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>

      <EditIntervalDialog
        vehicle={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          qc.invalidateQueries({ queryKey: ["admin", "vehicles", "service-manager"] });
        }}
      />
    </div>
  );
}

function EditIntervalDialog({
  vehicle,
  onClose,
  onSaved,
}: {
  vehicle: VehicleRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState<string>("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (vehicle) setValue(String(vehicle.service_interval_km ?? ""));
  }, [vehicle?.id]);

  const open = !!vehicle;

  async function save() {
    if (!vehicle) return;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
      toast.error("Enter a valid service interval (km)");
      return;
    }
    setSaving(true);
    const before = { service_interval_km: vehicle.service_interval_km };
    const after = { service_interval_km: n };
    const { error } = await supabase
      .from("vehicles" as never)
      .update({ service_interval_km: n } as never)
      .eq("id", vehicle.id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    void logActivity({
      module: "Service Manager",
      action: "update",
      entityType: "vehicle",
      entityId: vehicle.id,
      entityLabel: vehicle.vehicle_number,
      before,
      after,
    });
    toast.success("Service interval updated");
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Service Interval</DialogTitle>
        </DialogHeader>
        {vehicle && (
          <div className="modern-form-section">
            <div className="text-sm text-muted-foreground">
              Vehicle: <span className="font-medium text-foreground">{vehicle.vehicle_number}</span>
              {vehicle.name ? <> · {vehicle.name}</> : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="service_interval_km">Service Interval (km)</Label>
              <Input
                id="service_interval_km"
                type="number"
                min={1}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="e.g. 10000"
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
