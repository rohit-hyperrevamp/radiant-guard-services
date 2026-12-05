import { matchesSearch } from "@/lib/search-match";
import { matchesVehicleFilters, vehicleCardFilters } from "@/lib/vehicle-inventory-filters";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useCallback, useMemo, useState } from "react";
import { Car, Download, Edit2, Plus, Search, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction, notifySaved } from "@/components/ConfirmProvider";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { fmtDate } from "@/lib/vehicle-helpers";
import { MiniStat } from "@/components/MiniStat";
import { GuidedForm, useGuidedFormCloseGuard, useGuidedFormDraft, type GuidedFormStep } from "@/components/GuidedForm";
import { useSessionState } from "@/lib/use-session-state";



export const Route = createFileRoute("/admin/vehicles/inventory")({
  component: VehicleInventoryPage,
  head: () => ({ meta: [
    { title: "Vehicle Inventory | Radiant Guard Services" },
    { name: "description", content: "Manage fleet vehicles, registration details and vehicle status at Radiant Guard Services." },
    { property: "og:title", content: "Vehicle Inventory | Radiant Guard Services" },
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
};

const DEFAULT_SERVICE_INTERVAL_KM = 5000;

const QK = ["admin", "vehicles"] as const;
const MODULE = "Vehicle Inventory";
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
  };
}

function useVehicles() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Vehicle[]> => {
      const { data, error } = await supabase
        .from("vehicles" as never)
        .select("id,vehicle_id,vehicle_number,name,brand,make,type,year,color,registration_date,engine_number,chassis_number,fuel_type,owner,notes,enabled,service_interval_km")
        .order("vehicle_id", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<Vehicle, "id" | "vehicle_id">;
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

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.vehicle_number.trim()) throw new Error("Vehicle number is required");
      const { error } = await supabase.from("vehicles" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.vehicle_number, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase.from("vehicles" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (!matchesVehicleFilters(i, { query, typeFilter, fuelFilter, statusFilter })) return false;
      if (!q) return true;
      return (
        matchesSearch(q, [i.vehicle_id, i.vehicle_number, i.name, i.brand, i.make, i.engine_number, i.chassis_number, i.owner])
      );
    });
  }, [items, query, typeFilter, fuelFilter, statusFilter]);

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
        title="Vehicle Inventory"
        description="Master list of company vehicles."
        crumbs={[{ label: "Vehicles", to: "/admin/vehicles" }, { label: "Inventory" }]}
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { key: "all", label: "Total Vehicles", value: stats.total },
          { key: "enabled", label: "Enabled", value: stats.enabled },
          ...FUEL_TYPES.filter((f) => f !== "LPG" || stats.byFuel[f]).map((f) => ({ key: f, label: f, value: stats.byFuel[f] ?? 0 })),
        ].map((card) => (
          <Button
            key={card.key}
            variant="ghost"
            data-panel
            aria-label={`Show ${card.label.toLowerCase()} vehicles`}
            aria-pressed={activeCard === card.key}
            onClick={() => selectCard(card.key)}
            className={`block h-auto w-full min-w-0 whitespace-normal rounded-2xl p-0 text-left hover:bg-transparent sm:rounded-[26px] ${activeCard === card.key ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}
          >
            <MiniStat label={card.label} value={card.value} tone={card.key === "enabled" ? "accent" : undefined} />
          </Button>
        ))}
      </div>


      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search vehicles…" className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30" />
          </div>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="h-10 w-full rounded-lg sm:w-40"><SelectValue placeholder="All types" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={fuelFilter} onValueChange={setFuelFilter}>
            <SelectTrigger className="h-10 w-full rounded-lg sm:w-40"><SelectValue placeholder="All fuels" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All fuels</SelectItem>
              {FUEL_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-10 w-full rounded-lg sm:w-36"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All status</SelectItem>
              <SelectItem value="enabled">Enabled</SelectItem>
              <SelectItem value="disabled">Disabled</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="directory-actions flex flex-wrap gap-2">
          <Button onClick={() => setAddOpen(true)} className="h-10 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/90">
            <Plus className="mr-1.5 h-4 w-4" />Add Vehicle
          </Button>
          <Button
            variant="outline"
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
            className="h-10 rounded-lg"
          >
            <Download className="mr-1.5 h-4 w-4" />Export
          </Button>
        </div>
      </div>




      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-accent/10 px-5 py-2.5 text-xs font-medium text-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">{filtered.length}</span>
            <span className="uppercase tracking-[0.14em] text-muted-foreground">Total {filtered.length === 1 ? "vehicle" : "vehicles"}</span>
          </span>
        </div>

        <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((i) => (
            <div key={i.id} className="group relative flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-primary/10 px-2 py-0.5 font-mono text-sm font-bold text-primary">{i.vehicle_number || "—"}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${i.enabled ? "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-400" : "bg-secondary text-muted-foreground border-border"}`}>
                      {i.enabled ? "Enabled" : "Disabled"}
                    </span>
                  </div>
                  {i.name && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Car className="h-3.5 w-3.5" />
                      <span className="font-medium">{i.name}</span>
                    </div>
                  )}
                </div>
                <Switch
                  checked={i.enabled}
                  onCheckedChange={(val) =>
                    toggleMut.mutate({ id: i.id, enabled: val }, {
                      onSuccess: () => toast.success(val ? "Enabled" : "Disabled"),
                      onError: (e) => toast.error(e instanceof Error ? e.message : "Update failed"),
                    })
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/60 bg-secondary/30 p-3 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Owner</div>
                  <div className="truncate font-semibold text-foreground">{i.owner || "—"}</div>
                </div>
                <div className="min-w-0 text-right">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Brand / Make</div>
                  <div className="truncate font-semibold text-foreground">{[i.brand, i.make].filter(Boolean).join(" / ") || "—"}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Type</div>
                  <div className="font-medium text-foreground/90">{i.type || "—"}</div>
                </div>
                <div className="min-w-0 text-right">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Fuel</div>
                  <div className="font-medium text-foreground/90">{i.fuel_type || "—"}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Engine No.</div>
                  <div className="truncate font-mono font-medium text-foreground/80">{i.engine_number || "—"}</div>
                </div>
                <div className="min-w-0 text-right">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Chassis No.</div>
                  <div className="truncate font-mono font-medium text-foreground/80">{i.chassis_number || "—"}</div>
                </div>
                <div className="min-w-0 col-span-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Registration Date</div>
                  <div className="font-medium text-foreground/90">{fmtDate(i.registration_date)}</div>
                </div>
              </div>

              {i.year && (
                <div className="text-xs text-muted-foreground">
                  <span className="uppercase tracking-wider">Year:</span>{" "}
                  <span className="font-mono text-foreground/80">{i.year}</span>
                  {i.color && (
                    <>
                      <span className="mx-1 text-muted-foreground/50">|</span>
                      <span className="uppercase tracking-wider">Color:</span>{" "}
                      <span className="font-medium text-foreground/80">{i.color}</span>
                    </>
                  )}
                </div>
              )}

              <div className="list-row mt-auto flex items-center justify-end gap-1.5 border-t border-border/60 pt-2">
                <RecordViewButton
                  record={i}
                  title="Inventory details"
                  onEdit={() => setEditing(i)}
                />
                <Button size="icon" variant="ghost" aria-label="Edit vehicle" title="Edit vehicle" onClick={() => setEditing(i)}>
                  <Edit2 className="h-3.5 w-3.5" />
                </Button>
                <Button size="icon" variant="ghost" aria-label="Delete vehicle" title="Delete vehicle" onClick={() => setDeleting(i)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="col-span-full py-12 text-center text-sm text-muted-foreground">No vehicles found.</div>
          )}
        </div>
      </div>

      <VehicleFormDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add Vehicle"
        onSubmit={async (p) => {
          try { await addMut.mutateAsync(p); void notifySaved({ title: "Saved", description: "Vehicle added" }); return null; }
          catch (e) { return e instanceof Error ? e.message : "Could not add vehicle"; }
        }}
      />
      <VehicleFormDialog
        open={!!editing}
        initial={editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title="Edit Vehicle"
        onSubmit={async (p) => {
          if (!editing) return null;
          try { await updateMut.mutateAsync({ id: editing.id, p }); void notifySaved({ title: "Saved", description: "Vehicle updated" }); setEditing(null); return null; }
          catch (e) { return e instanceof Error ? e.message : "Could not update vehicle"; }
        }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete vehicle?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && <span className="font-semibold text-foreground">{deleting.vehicle_number}</span>} — this will also remove its FastTag, insurance and PUC records.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try { await deleteMut.mutateAsync(deleting.id); toast.success("Vehicle deleted"); setDeleting(null); }
                catch (e) { toast.error(e instanceof Error ? e.message : "Delete failed"); }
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
  onSubmit: (p: Omit<Vehicle, "id" | "vehicle_id">) => Promise<string | null>;
}) {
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
  });

  type VehicleDraft = Omit<Vehicle, "id" | "vehicle_id">;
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
    const err = await onSubmit(draftValue);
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
          <div className="modern-form-toggle sm:col-span-2"><div><div className="text-sm font-medium">Enabled</div><div className="text-xs text-muted-foreground">Show in dropdowns</div></div><Switch checked={enabled} onCheckedChange={setEnabled} /></div>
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
            <p className="text-xs text-muted-foreground">Service Manager uses this to auto-calculate the next service due for this vehicle. Defaults to {DEFAULT_SERVICE_INTERVAL_KM.toLocaleString()} km.</p>
          </div>
        </div>}
        {stepKey === "review" && <div className="modern-form-section"><h3 className="modern-form-section-title">Review vehicle</h3><dl className="grid gap-4 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted-foreground">Vehicle number</dt><dd className="mt-1 font-medium">{vehicleNumber}</dd></div><div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="mt-1 font-medium">{owner || "Not entered"}</dd></div><div><dt className="text-xs text-muted-foreground">Vehicle</dt><dd className="mt-1 font-medium">{[brand, make].filter(Boolean).join(" ") || name || "Not entered"}</dd></div><div><dt className="text-xs text-muted-foreground">Type</dt><dd className="mt-1 font-medium">{type} · {fuelType}</dd></div><div><dt className="text-xs text-muted-foreground">Registration</dt><dd className="mt-1 font-medium">{registrationDate || "Not entered"}</dd></div><div><dt className="text-xs text-muted-foreground">Service interval</dt><dd className="mt-1 font-medium">{Number(serviceIntervalKm || DEFAULT_SERVICE_INTERVAL_KM).toLocaleString()} km</dd></div></dl></div>}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}

function useResetOnOpen(open: boolean, reset: () => void) {
  const [last, setLast] = useState(false);
  if (open !== last) { setLast(open); if (open) reset(); }
}
