import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { matchesVehicleFilters, vehicleCardFilters } from "@/lib/vehicle-inventory-filters";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useCallback, useMemo, useState } from "react";
import { Car, Download, Edit2, Plus, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction, notifySaved } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { fmtDate } from "@/lib/vehicle-helpers";
import { GuidedForm, useGuidedFormCloseGuard, useGuidedFormDraft, type GuidedFormStep } from "@/components/GuidedForm";
import { useSessionState } from "@/lib/use-session-state";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { TRANSPORT, expiryState, fetchVehicleOverview, indiaToday, serviceDue, uploadTransportFile, type VehicleOverview } from "@/lib/transport";
import { VehicleFileDialog, dueClass } from "@/components/transport/VehicleFileDialog";
import { Badge } from "@/components/ui/badge";
import { FolderOpen } from "lucide-react";
import { errorText } from "@/lib/form-copy";



export const Route = createFileRoute("/admin/vehicles/inventory")({
  component: VehicleInventoryPage,
  head: () => ({ meta: [
    { title: "Vehicles | Radiant Guard Services" },
    { name: "description", content: "Manage fleet vehicles, registration details and vehicle status at Radiant Guard Services." },
    { property: "og:title", content: "Vehicles | Radiant Guard Services" },
    { property: "og:description", content: "Manage Radiant fleet vehicle records and registration details." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});

type Vehicle = {
  id: string;
  vehicle_id: string;
  vehicle_number: string;
  name: string;
  brand: string;
  make: string;
  type: string;
  year: number | null;
  color: string;
  registration_date: string | null;
  engine_number: string;
  chassis_number: string;
  fuel_type: string;
  owner: string;
  notes: string;
  enabled: boolean;
  service_interval_km: number;
  rc_file_path: string;
};

const DEFAULT_SERVICE_INTERVAL_KM = 5000;

const QK = ["admin", "vehicles"] as const;
const MODULE = "Vehicles";
const ENTITY = "vehicles";
const TYPES = ["Car", "SUV", "Sedan", "Hatchback", "Bike", "Scooter", "Truck", "Van", "Bus", "Tempo", "Auto", "Other"];
const FUEL_TYPES = ["Petrol", "Diesel", "CNG", "Electric", "Hybrid", "LPG"];

function rowToItem(r: Record<string, unknown>): Vehicle {
  return {
    id: String(r.id),
    vehicle_id: String(r.vehicle_id ?? ""),
    vehicle_number: String(r.vehicle_number ?? ""),
    name: String(r.name ?? ""),
    brand: String(r.brand ?? ""),
    make: String(r.make ?? ""),
    type: String(r.type ?? ""),
    year: r.year == null ? null : Number(r.year),
    color: String(r.color ?? ""),
    registration_date: (r.registration_date as string) ?? null,
    engine_number: String(r.engine_number ?? ""),
    chassis_number: String(r.chassis_number ?? ""),
    fuel_type: String(r.fuel_type ?? ""),
    owner: String(r.owner ?? ""),
    notes: String(r.notes ?? ""),
    enabled: Boolean(r.enabled ?? true),
    service_interval_km: r.service_interval_km == null ? DEFAULT_SERVICE_INTERVAL_KM : Number(r.service_interval_km),
    rc_file_path: String(r.rc_file_path ?? ""),
  };
}

function useVehicles() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Vehicle[]> => {
      const { data, error } = await supabase
        .from("vehicles" as never)
        .select("id,vehicle_id,vehicle_number,name,brand,make,type,year,color,registration_date,engine_number,chassis_number,fuel_type,owner,notes,enabled,service_interval_km,rc_file_path")
        .order("vehicle_id", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<Vehicle, "id" | "vehicle_id" | "rc_file_path">;
  const attachRc = async (id: string, rc: File | null | undefined) => {
    if (!rc) return;
    const path = await uploadTransportFile(rc, "rc", { kind: "vehicle", vehicleId: id, folder: "rc" });
    const { error } = await supabase.from("vehicles" as never).update({ rc_file_path: path } as never).eq("id", id);
    if (error) throw error;
  };
  const toRow = (p: Payload) => ({
    vehicle_number: p.vehicle_number.trim().toUpperCase(),
    name: p.name.trim(),
    brand: p.brand.trim(),
    make: p.make.trim(),
    type: p.type.trim(),
    year: p.year,
    color: p.color.trim(),
    registration_date: p.registration_date || null,
    engine_number: p.engine_number.trim().toUpperCase(),
    chassis_number: p.chassis_number.trim().toUpperCase(),
    fuel_type: p.fuel_type.trim(),
    owner: p.owner.trim(),
    notes: p.notes.trim(),
    enabled: p.enabled,
    service_interval_km: p.service_interval_km > 0 ? Math.round(p.service_interval_km) : DEFAULT_SERVICE_INTERVAL_KM,
  });

  // "MH12AB4321" and "mh12 ab-4321" are the same vehicle.
  const plainNumber = (n: string) => n.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const refuseSameVehicle = (number: string, id?: string) => {
    const same = items.find((i) => i.id !== id && plainNumber(i.vehicle_number) === plainNumber(number));
    if (same) throw new Error(`${same.vehicle_number} is already in the vehicle list${same.enabled ? "" : " (removed from use)"}`);
  };

  const addMut = useMutation({
    mutationFn: async ({ p, rc }: { p: Payload; rc?: File | null }) => {
      if (!p.vehicle_number.trim()) throw new Error("Vehicle number is required");
      refuseSameVehicle(p.vehicle_number);
      const { data, error } = await supabase.from("vehicles" as never).insert(toRow(p) as never).select("id").single();
      if (error) throw error;
      try {
        await attachRc(String((data as unknown as { id: string }).id), rc);
      } catch {
        // The vehicle itself is saved: saving again would be refused as a duplicate.
        toast.warning("Vehicle added, but the RC file did not upload. Open Edit to attach it.");
      }
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.vehicle_number, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, p, rc }: { id: string; p: Payload; rc?: File | null }) => {
      refuseSameVehicle(p.vehicle_number, id);
      const { error } = await supabase.from("vehicles" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      await attachRc(id, rc);
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.vehicle_number, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("vehicles" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("vehicles" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  return { items, addMut, updateMut, toggleMut, deleteMut };
}


function VehicleInventoryPage() {
  const { items, addMut, updateMut, toggleMut, deleteMut } = useVehicles();
  const [query, setQuery] = useSessionState("admin.vehicles.inventory:query", "");
  const [typeFilter, setTypeFilter] = useSessionState<string>("admin.vehicles.inventory:typeFilter", "all");
  const [fuelFilter, setFuelFilter] = useSessionState<string>("admin.vehicles.inventory:fuelFilter", "all");
  const [statusFilter, setStatusFilter] = useSessionState<string>("admin.vehicles.inventory:statusFilter", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Vehicle | null>(null);
  const [deleting, setDeleting] = useState<Vehicle | null>(null);
  const [fileOf, setFileOf] = useState<Vehicle | null>(null);
  const session = useHasSupabaseSession();
  const perms = useCurrentPermissions();
  const canEdit = perms.canSub("vehicles", "vehicle_inventory", "edit");
  const canDelete = perms.canSub("vehicles", "vehicle_inventory", "delete");
  const overviewQ = useQuery({ queryKey: ["transport", "vehicle-overview"], enabled: session, queryFn: fetchVehicleOverview, staleTime: 60_000 });
  const overview = useMemo(() => new Map((overviewQ.data ?? []).map((o) => [o.id, o] as [string, VehicleOverview])), [overviewQ.data]);
  const today = indiaToday();

  const selectCard = (card: string) => {
    const next = vehicleCardFilters(card);
    setQuery(next.query);
    setTypeFilter(next.typeFilter);
    setFuelFilter(next.fuelFilter);
    setStatusFilter(next.statusFilter);
  };
  const activeCard = query.trim() || typeFilter !== "all" || statusFilter === "disabled"
    ? null
    : statusFilter === "enabled" && fuelFilter === "all"
      ? "enabled"
      : statusFilter === "all" ? fuelFilter : null;

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = items.filter((i) => matchesVehicleFilters(i, { query: deferredQuery, typeFilter, fuelFilter, statusFilter }));
    return rankBySearch(list, q, (i) => [i.vehicle_number, i.vehicle_id, i.name, i.brand, i.make, i.engine_number, i.chassis_number, i.owner]);
  }, [items, deferredQuery, typeFilter, fuelFilter, statusFilter]);

  const stats = useMemo(() => {
    const byFuel: Record<string, number> = {};
    let enabled = 0;
    for (const v of items) {
      if (v.enabled) enabled++;
      const k = (v.fuel_type || "Unspecified").trim() || "Unspecified";
      byFuel[k] = (byFuel[k] ?? 0) + 1;
    }
    return { total: items.length, enabled, byFuel };
  }, [items]);

  return (
    <div>
      <PageHeader
        title={TRANSPORT.vehicles}
        description="Every company vehicle with its papers, latest odometer and what is due next."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.vehicles }]}
        actions={
          <>
            <Button
              variant="outline"
              className="rounded-full"
              disabled={filtered.length === 0}
              onClick={() =>
                downloadCsv(
                  "vehicles",
                  filtered.map((i) => ({
                    vehicle_id: i.vehicle_id,
                    vehicle_number: i.vehicle_number,
                    name: i.name,
                    owner: i.owner,
                    brand: i.brand,
                    make: i.make,
                    type: i.type,
                    fuel_type: i.fuel_type,
                    year: i.year ?? "",
                    color: i.color,
                    engine_number: i.engine_number,
                    chassis_number: i.chassis_number,
                    registration_date: i.registration_date ?? "",
                    enabled: i.enabled ? "Yes" : "No",
                  })),
                  [
                    { key: "vehicle_id", header: "Vehicle ID" },
                    { key: "vehicle_number", header: "Vehicle Number" },
                    { key: "name", header: "Name" },
                    { key: "owner", header: "Owner" },
                    { key: "brand", header: "Brand" },
                    { key: "make", header: "Make" },
                    { key: "type", header: "Type" },
                    { key: "fuel_type", header: "Fuel Type" },
                    { key: "year", header: "Year" },
                    { key: "color", header: "Color" },
                    { key: "engine_number", header: "Engine No." },
                    { key: "chassis_number", header: "Chassis No." },
                    { key: "registration_date", header: "Registration Date" },
                    { key: "enabled", header: "Enabled" },
                  ],
                )
              }
            >
              <Download className="mr-1.5 h-4 w-4" />Export
            </Button>
            {canEdit && <Button onClick={() => setAddOpen(true)} className="rounded-full">
              <Plus className="mr-1.5 h-4 w-4" />Add vehicle
            </Button>}
          </>
        }
        kpis={
          <>
            <PageStat label="Total vehicles" value={stats.total.toLocaleString("en-IN")} icon={Car} onClick={() => selectCard("all")} active={activeCard === "all"} />
            <PageStat label="In use" value={stats.enabled.toLocaleString("en-IN")} onClick={() => selectCard("enabled")} active={activeCard === "enabled"} />
            <PageStat label="Removed from use" value={(stats.total - stats.enabled).toLocaleString("en-IN")} onClick={() => { selectCard("all"); setStatusFilter("disabled"); }} active={statusFilter === "disabled"} />
          </>
        }
      />

      <RegisterCard
        title="Vehicle register"
        subtitle={`${stats.total.toLocaleString("en-IN")} vehicles · ${stats.enabled.toLocaleString("en-IN")} in use · ${(stats.total - stats.enabled).toLocaleString("en-IN")} removed from use`}
        tabs={
          <RegisterTabs
            label="Vehicle filter"
            value={activeCard ?? ""}
            onChange={selectCard}
            items={[
              { value: "all", label: "All", count: stats.total },
              { value: "enabled", label: "In use", count: stats.enabled },
              ...FUEL_TYPES.filter((f) => f !== "LPG" || stats.byFuel[f]).map((f) => ({ value: f, label: f, count: stats.byFuel[f] ?? 0 })),
            ]}
          />
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-40"><SelectValue placeholder="All types" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={fuelFilter} onValueChange={setFuelFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-40"><SelectValue placeholder="All fuels" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All fuels</SelectItem>
                {FUEL_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-36"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All status</SelectItem>
                <SelectItem value="enabled">In use</SelectItem>
                <SelectItem value="disabled">Removed from use</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search vehicles…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "vehicle" : "vehicles"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Vehicle", "Odometer", "Service", "Insurance until", "PUC until", "In use", ""].map((h, idx) => (
                  <th key={h || idx} className="px-4 py-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => (
                <tr key={i.id} className="border-t border-border transition-colors hover:bg-secondary/60">
                  <td data-label="Vehicle" className="px-4 py-3">
                    <RegisterNameCell keepName
                      name={i.vehicle_number || "—"}
                      secondary={[i.name, [i.brand, i.make].filter(Boolean).join(" / "), i.year, i.color].filter(Boolean).join(" · ") || undefined}
                      avatarText={i.name || i.vehicle_number}
                    />
                  </td>
                  {(() => {
                    const o = overview.get(i.id);
                    const svc = serviceDue(o?.latest_km, o?.next_due_km, o?.next_due_date, today);
                    const ins = expiryState(o?.insurance_end, today);
                    const puc = expiryState(o?.puc_expiry, today);
                    const svcText = svc.state === "none" ? "Not recorded" : svc.state === "expired" ? "Overdue"
                      : svc.kmLeft != null ? `Due in ${svc.kmLeft.toLocaleString("en-IN")} km` : `Due in ${svc.daysLeft} days`;
                    const until = (st: typeof ins, d: string | null | undefined) => st.state === "none" ? "Not recorded" : st.state === "expired" ? `Ended ${fmtDate(d)}` : fmtDate(d);
                    return (
                      <>
                        <td data-label="Odometer" className="px-4 py-3 whitespace-nowrap tabular-nums">
                          {o?.latest_km != null ? <>{o.latest_km.toLocaleString("en-IN")} km<span className="block text-[12px] text-muted-foreground">{fmtDate(o.latest_km_at)} · {o.latest_km_source}</span></> : <span className="text-muted-foreground">No reading</span>}
                        </td>
                        <td data-label="Service" className="px-4 py-3"><Badge variant="outline" className={dueClass(svc.state)}>{svcText}</Badge></td>
                        <td data-label="Insurance until" className="px-4 py-3"><Badge variant="outline" className={dueClass(ins.state)}>{until(ins, o?.insurance_end)}</Badge></td>
                        <td data-label="PUC until" className="px-4 py-3"><Badge variant="outline" className={dueClass(puc.state)}>{until(puc, o?.puc_expiry)}</Badge></td>
                      </>
                    );
                  })()}
                  <td data-label="In use" className="px-4 py-3">
                    <Switch
                      checked={i.enabled}
                      disabled={!canEdit}
                      aria-label={i.enabled ? "Remove from use" : "Put back in use"}
                      onCheckedChange={(val) =>
                        toggleMut.mutate({ id: i.id, enabled: val }, {
                          onSuccess: () => toast.success(val ? "Back in use" : "Removed from use"),
                          onError: (e) => toast.error(errorText(e, "Update failed")),
                        })
                      }
                    />
                  </td>
                  <td data-label="Actions" data-col="actions" className="px-4 py-3">
                    <div className="list-row flex items-center justify-end gap-1">
                      <Button size="sm" variant="outline" className="rounded-full" onClick={() => setFileOf(i)}>
                        <FolderOpen className="mr-1.5 h-4 w-4" />Open file
                      </Button>
                      <RowActionsMenu
                        actions={[
                          { label: "Edit vehicle", icon: Edit2, hidden: !canEdit, onClick: () => setEditing(i) },
                          { label: "Delete vehicle", icon: Trash2, destructive: true, hidden: !canDelete, onClick: () => setDeleting(i) },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No vehicles found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>

      <VehicleFormDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add vehicle"
        onSubmit={async (p, rc) => {
          try { await addMut.mutateAsync({ p, rc }); void notifySaved({ title: "Saved", description: "Vehicle added" }); return null; }
          catch (e) { return errorText(e, "Could not add vehicle"); }
        }}
      />
      <VehicleFormDialog
        open={!!editing}
        initial={editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title="Edit vehicle"
        onSubmit={async (p, rc) => {
          if (!editing) return null;
          try { await updateMut.mutateAsync({ id: editing.id, p, rc }); void notifySaved({ title: "Saved", description: "Vehicle updated" }); setEditing(null); return null; }
          catch (e) { return errorText(e, "Could not update vehicle"); }
        }}
      />

      {fileOf && <VehicleFileDialog vehicle={fileOf} overview={overview.get(fileOf.id)} onOpenChange={(o) => !o && setFileOf(null)} />}

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete vehicle?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && <span className="font-semibold text-foreground">{deleting.vehicle_number}</span>} — this also removes its FASTag, insurance and PUC records. To keep its history, switch "In use" off instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try { await deleteMut.mutateAsync(deleting.id); toast.success("Vehicle deleted"); setDeleting(null); }
                catch (e) { toast.error(errorText(e, "Delete failed")); }
              }}
            >Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function VehicleFormDialog({ open, onOpenChange, title, initial, onSubmit }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  initial?: Vehicle | null;
  onSubmit: (p: Omit<Vehicle, "id" | "vehicle_id" | "rc_file_path">, rc: File | null) => Promise<string | null>;
}) {
  const [rcFile, setRcFile] = useState<File | null>(null);
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [brand, setBrand] = useState("");
  const [make, setMake] = useState("");
  const [type, setType] = useState("Car");
  const [fuelType, setFuelType] = useState("Petrol");
  const [year, setYear] = useState<string>("");
  const [color, setColor] = useState("");
  const [registrationDate, setRegistrationDate] = useState("");
  const [engineNumber, setEngineNumber] = useState("");
  const [chassisNumber, setChassisNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [serviceIntervalKm, setServiceIntervalKm] = useState<string>(String(DEFAULT_SERVICE_INTERVAL_KM));
  const [saving, setSaving] = useState(false);
  const [stepKey, setStepKey] = useState("identity");

  useResetOnOpen(open, () => {
    setVehicleNumber(initial?.vehicle_number ?? "");
    setName(initial?.name ?? "");
    setOwner(initial?.owner ?? "");
    setBrand(initial?.brand ?? "");
    setMake(initial?.make ?? "");
    setType(initial?.type || "Car");
    setFuelType(initial?.fuel_type || "Petrol");
    setYear(initial?.year != null ? String(initial.year) : "");
    setColor(initial?.color ?? "");
    setRegistrationDate(initial?.registration_date ?? "");
    setEngineNumber(initial?.engine_number ?? "");
    setChassisNumber(initial?.chassis_number ?? "");
    setNotes(initial?.notes ?? "");
    setEnabled(initial?.enabled ?? true);
    setServiceIntervalKm(String(initial?.service_interval_km ?? DEFAULT_SERVICE_INTERVAL_KM));
    setStepKey("identity");
    setRcFile(null);
  });

  type VehicleDraft = Omit<Vehicle, "id" | "vehicle_id" | "rc_file_path">;
  const draftValue = useMemo<VehicleDraft>(() => ({
    vehicle_number: vehicleNumber, name, owner, brand, make, type, color, notes, enabled,
    fuel_type: fuelType, engine_number: engineNumber, chassis_number: chassisNumber,
    year: year ? Number(year) : null, registration_date: registrationDate || null,
    service_interval_km: serviceIntervalKm ? Number(serviceIntervalKm) : DEFAULT_SERVICE_INTERVAL_KM,
  }), [vehicleNumber, name, owner, brand, make, type, color, notes, enabled, fuelType, engineNumber, chassisNumber, year, registrationDate, serviceIntervalKm]);
  const restoreDraft = useCallback((value: VehicleDraft) => {
    setVehicleNumber(value.vehicle_number); setName(value.name); setOwner(value.owner); setBrand(value.brand);
    setMake(value.make); setType(value.type); setColor(value.color); setNotes(value.notes); setEnabled(value.enabled);
    setFuelType(value.fuel_type); setEngineNumber(value.engine_number); setChassisNumber(value.chassis_number);
    setYear(value.year == null ? "" : String(value.year)); setRegistrationDate(value.registration_date ?? "");
    setServiceIntervalKm(String(value.service_interval_km ?? DEFAULT_SERVICE_INTERVAL_KM));
  }, []);
  const meaningfulDraft = useCallback((value: VehicleDraft) => Boolean(value.vehicle_number || value.name || value.owner), []);
  const draft = useGuidedFormDraft({ open, storageKey: initial ? null : "rg-wizard-draft-vehicle", value: draftValue, onRestore: restoreDraft, isMeaningful: meaningfulDraft });
  const steps: GuidedFormStep[] = [
    { key: "identity", label: "Identity", caption: "Registration and ownership" },
    { key: "specs", label: "Vehicle details", caption: "Type, fuel and model" },
    { key: "records", label: "Records", caption: "Registration and service details" },
    { key: "review", label: "Review", caption: "Check and save the vehicle" },
  ];
  const isStepComplete = (key: string): boolean => {
    if (key === "identity") return Boolean(vehicleNumber.trim());
    if (key === "specs") return Boolean(type && fuelType);
    if (key === "records") return true;
    return isStepComplete("identity") && isStepComplete("specs");
  };
  const requestStep = (key: string) => {
    const target = steps.findIndex((step) => step.key === key);
    if (target > 0 && !vehicleNumber.trim()) toast.warning("Vehicle details are incomplete: vehicle number is required");
    setStepKey(key);
  };
  const saveVehicle = async () => {
    if (!vehicleNumber.trim()) { toast.error("Vehicle number is required"); setStepKey("identity"); return; }
    setSaving(true);
    const err = await onSubmit(draftValue, rcFile);
    setSaving(false);
    if (err) toast.error(err);
    else { draft.clear(); onOpenChange(false); }
  };

  const closeGuard = useGuidedFormCloseGuard(() => onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={closeGuard.onOpenChange}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-card p-0 sm:h-auto sm:max-h-[92dvh] sm:w-[94vw] sm:max-w-5xl sm:rounded-xl sm:border">
        <DialogHeader className="sr-only"><DialogTitle>{title}</DialogTitle><DialogDescription>Vehicle setup</DialogDescription></DialogHeader>
        <GuidedForm closeGuardRef={closeGuard.ref} title={title} steps={steps} stepKey={stepKey} onStepChange={requestStep} isStepComplete={isStepComplete} onCancel={() => onOpenChange(false)} onSaveDraft={initial ? undefined : () => { draft.save(); toast.success("Draft saved"); }} onSubmit={() => void saveVehicle()} saving={saving} submitLabel="Save vehicle">
        {draft.hasDraft && !initial && stepKey === "identity" && <div className="mb-4 flex items-center justify-between rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm"><span className="text-muted-foreground">Saved draft available</span><Button size="sm" variant="outline" onClick={draft.restore}>Restore</Button></div>}
        {stepKey === "identity" && <div className="modern-form-section grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Vehicle Number<span className="ml-0.5 text-destructive">*</span></Label>
            <Input value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())} placeholder="e.g. KA01AB1234" />
          </div>
          <div className="grid gap-2"><Label>Owner</Label><Input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Owner name / company" /></div>
          <div className="grid gap-2"><Label>Name / Label</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Manager Car" /></div>
          <div className="modern-form-toggle sm:col-span-2"><div><div className="text-sm font-medium">In use</div><div className="text-xs text-muted-foreground">Can be booked for trips and expenses</div></div><Switch checked={enabled} onCheckedChange={setEnabled} /></div>
        </div>}
        {stepKey === "specs" && <div className="modern-form-section grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Type</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Fuel Type</Label>
            <Select value={fuelType} onValueChange={setFuelType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{FUEL_TYPES.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2"><Label>Brand</Label><Input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="e.g. Maruti Suzuki" /></div>
          <div className="grid gap-2"><Label>Make / Model</Label><Input value={make} onChange={(e) => setMake(e.target.value)} placeholder="e.g. Swift VXi" /></div>
          <div className="grid gap-2"><Label>Year</Label><Input type="number" value={year} onChange={(e) => setYear(e.target.value)} placeholder="e.g. 2022" min={1980} max={2100} /></div>
          <div className="grid gap-2"><Label>Color</Label><Input value={color} onChange={(e) => setColor(e.target.value)} placeholder="e.g. White" /></div>
        </div>}
        {stepKey === "records" && <div className="modern-form-section grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2"><Label>Engine Number</Label><Input value={engineNumber} onChange={(e) => setEngineNumber(e.target.value.toUpperCase())} placeholder="Engine no." /></div>
          <div className="grid gap-2"><Label>Chassis Number</Label><Input value={chassisNumber} onChange={(e) => setChassisNumber(e.target.value.toUpperCase())} placeholder="Chassis / VIN" /></div>
          <div className="grid gap-2 sm:col-span-2"><Label>Registration Date</Label><Input type="date" value={registrationDate} onChange={(e) => setRegistrationDate(e.target.value)} /></div>
          <div className="grid gap-2 sm:col-span-2">
            <Label>RC copy (photo or PDF)</Label>
            <Input type="file" accept="image/*,application/pdf" onChange={(e) => setRcFile(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-muted-foreground">{initial?.rc_file_path ? "An RC copy is saved. Choose a file only to replace it." : "Kept privately; opens with a short-lived link."}</p>
          </div>
          <div className="grid gap-2 sm:col-span-2"><Label>Notes</Label><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /></div>
          <div className="grid gap-2 sm:col-span-2">
            <Label>Service Interval (km)</Label>
            <Input
              type="number"
              min={500}
              step={500}
              value={serviceIntervalKm}
              onChange={(e) => setServiceIntervalKm(e.target.value)}
              placeholder="e.g. 5000"
            />
            <p className="text-xs text-muted-foreground">Used for the next service due when a service record has no next-due km. Defaults to {DEFAULT_SERVICE_INTERVAL_KM.toLocaleString("en-IN")} km.</p>
          </div>
        </div>}
        {stepKey === "review" && <div className="modern-form-section"><h3 className="modern-form-section-title">Review vehicle</h3><dl className="grid gap-4 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted-foreground">Vehicle number</dt><dd className="mt-1 font-medium">{vehicleNumber}</dd></div><div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="mt-1 font-medium">{owner || "Not entered"}</dd></div><div><dt className="text-xs text-muted-foreground">Vehicle</dt><dd className="mt-1 font-medium">{[brand, make].filter(Boolean).join(" ") || name || "Not entered"}</dd></div><div><dt className="text-xs text-muted-foreground">Type</dt><dd className="mt-1 font-medium">{type} · {fuelType}</dd></div><div><dt className="text-xs text-muted-foreground">Registration</dt><dd className="mt-1 font-medium">{registrationDate || "Not entered"}</dd></div><div><dt className="text-xs text-muted-foreground">Service interval</dt><dd className="mt-1 font-medium">{Number(serviceIntervalKm || DEFAULT_SERVICE_INTERVAL_KM).toLocaleString("en-IN")} km</dd></div></dl></div>}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}

function useResetOnOpen(open: boolean, reset: () => void) {
  const [last, setLast] = useState(false);
  if (open !== last) { setLast(open); if (open) reset(); }
}
