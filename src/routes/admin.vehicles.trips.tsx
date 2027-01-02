import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { FormFooter } from "@/components/FormFooter";
import { FormField, useFormErrors } from "@/components/FormField";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { CalendarClock, Eye, Plus, RotateCcw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch } from "@/lib/search-match";
import { logActivity } from "@/lib/activity-log";
import { fmtDate, useVehicleOptions, vehicleLabel } from "@/lib/vehicle-helpers";
import {
  ACTIVE_TRIP_STATUSES,
  TRANSPORT,
  TRIP_PURPOSES,
  TRIP_STATUS_LABEL,
  fetchTripOptions,
  fetchTripPlaces,
  indiaToday,
  tripAction,
  tripKindLabel,
  tripKmText,
  tripPurposeLabel,
  tripRoute,
  DRIVER_STATES,
  driverGroups,
  driverState,
  tripStage,
  type TripStatus,
} from "@/lib/transport";
import { errorText } from "@/lib/form-copy";
import { TripKindPicker, type JobKind } from "@/components/transport/TripKindPicker";
import { TripViewDialog, fetchTripMoney, fuelText } from "@/components/transport/TripViewDialog";

export const Route = createFileRoute("/admin/vehicles/trips")({
  validateSearch: (search: Record<string, unknown>): { trip?: string; new?: true } => ({
    ...(typeof search.trip === "string" && search.trip ? { trip: search.trip } : {}),
    // Dashboard "Book trip": the form is already open.
    ...(search.new === true || search.new === "true" ? { new: true as const } : {}),
  }),
  head: () => ({ meta: [{ title: "Trips | Radiant Guard Services" }, { name: "description", content: "Book trips, see who is free and follow every trip." }] }),
  component: TripsPage,
});

type Trip = {
  id: string;
  driver_id: string;
  vehicle_id: string | null;
  trip_date: string;
  start_time: string | null;
  end_time: string | null;
  purpose_kind: string;
  purpose: string;
  customer_id: string | null;
  unit_id: string | null;
  passengers: string;
  from_location: string;
  to_location: string;
  notes: string;
  status: TripStatus;
  decline_reason: string;
  start_km: number | null;
  end_km: number | null;
  trip_kind: string | null;
  started_at: string | null;
  reached_at: string | null;
  waiting_at: string | null;
  return_at: string | null;
  completed_at: string | null;
  route_km: number | null;
  driver: { full_name: string; employee_code: string | null } | null;
  customer: { name: string } | null;
  unit: { name: string } | null;
};

const QK = ["transport", "trips"] as const;
const STATUS_TABS: Array<{ value: "all" | TripStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: TRIP_STATUS_LABEL.pending },
  { value: "accepted", label: TRIP_STATUS_LABEL.accepted },
  { value: "started", label: TRIP_STATUS_LABEL.started },
  { value: "completed", label: TRIP_STATUS_LABEL.completed },
  { value: "declined", label: TRIP_STATUS_LABEL.declined },
  { value: "cancelled", label: TRIP_STATUS_LABEL.cancelled },
];
const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");
function daysAgo(today: string, n: number) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
function statusClass(s: TripStatus) {
  if (s === "declined") return "border-transparent bg-destructive/15 text-destructive";
  if (s === "pending") return "border-transparent bg-warning/15 text-warning";
  if (s === "started") return "border-transparent bg-primary/15 text-primary";
  if (s === "cancelled") return "text-muted-foreground";
  return "border-transparent bg-secondary text-foreground";
}

function TripsPage() {
  const session = useHasSupabaseSession();
  const perms = useCurrentPermissions();
  const canEdit = perms.canSub("vehicles", "trips", "edit");
  const qc = useQueryClient();
  const { trip: focusTrip, new: openNew } = Route.useSearch();
  const today = indiaToday();
  // Names come from every vehicle (history of removed ones too); pickers offer only those in use.
  const vehiclesQ = useVehicleOptions({ includeRemoved: true });
  const vehicles = useMemo(() => (vehiclesQ.data ?? []).filter((v) => v.enabled !== false), [vehiclesQ.data]);
  const vMap = useMemo(() => new Map((vehiclesQ.data ?? []).map((v) => [v.id, v])), [vehiclesQ.data]);
  const [tab, setTab] = useSessionState<"all" | TripStatus>("admin.vehicles.trips:tab", "all");
  const [driverFilter, setDriverFilter] = useSessionState("admin.vehicles.trips:driver", "all");
  const [vehicleFilter, setVehicleFilter] = useSessionState("admin.vehicles.trips:vehicle", "all");
  const [clientFilter, setClientFilter] = useSessionState("admin.vehicles.trips:client", "all");
  const [from, setFrom] = useSessionState("admin.vehicles.trips:from", daysAgo(today, 30));
  const [to, setTo] = useSessionState("admin.vehicles.trips:to", "");
  const [search, setSearch] = useSessionState("admin.vehicles.trips:search", "");
  const deferred = useDeferredValue(search);
  // A notice opens one trip: old filters must not hide it.
  useEffect(() => {
    if (!focusTrip) return;
    setTab("all"); setDriverFilter("all"); setVehicleFilter("all"); setClientFilter("all"); setSearch(""); setTo("");
    setFrom((f) => (f && f > daysAgo(today, 30) ? daysAgo(today, 30) : f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTrip]);
  const [booking, setBooking] = useState<Partial<Trip> | null>(openNew && canEdit ? {} : null);
  const [cancelling, setCancelling] = useState<Trip | null>(null);
  const [viewing, setViewing] = useState<Trip | null>(null);

  const tripsQ = useQuery({
    queryKey: [...QK, from, to],
    enabled: session,
    refetchInterval: 60_000,
    queryFn: async (): Promise<Trip[]> => {
      let q = supabase
        .from("driver_trips" as never)
        .select("id,driver_id,vehicle_id,trip_date,start_time,end_time,purpose_kind,purpose,customer_id,unit_id,passengers,from_location,to_location,notes,status,decline_reason,start_km,end_km,trip_kind,started_at,reached_at,waiting_at,return_at,completed_at,route_km,driver:candidates!driver_id(full_name,employee_code),customer:customers!customer_id(name),unit:units!unit_id(name)")
        .order("trip_date", { ascending: false })
        .order("start_time", { ascending: false, nullsFirst: false })
        .limit(1000);
      if (from) q = q.gte("trip_date", from);
      if (to) q = q.lte("trip_date", to);
      const { data, error } = await q;
      if (error) throw error;
      return (data as unknown as Trip[]) ?? [];
    },
  });
  const placesQ = useQuery({ queryKey: ["transport", "trip-places"], enabled: session, queryFn: fetchTripPlaces, staleTime: 5 * 60_000 });
  const trips = tripsQ.data ?? [];

  // Fuel the drivers entered on these jobs, for people who may open Expenses.
  const seesMoney = perms.canSub("vehicles", "expense_manager");
  const doneIds = trips.filter((t) => t.status === "completed" || t.status === "started").map((t) => t.id);
  const moneyQ = useQuery({ queryKey: [...QK, "money", doneIds.join()], enabled: seesMoney && doneIds.length > 0, queryFn: () => fetchTripMoney(doneIds), placeholderData: (old) => old });

  const drivers = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of trips) if (t.driver) m.set(t.driver_id, t.driver.full_name);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [trips]);

  const base = trips.filter((t) => (driverFilter === "all" || t.driver_id === driverFilter)
    && (vehicleFilter === "all" || t.vehicle_id === vehicleFilter)
    && (clientFilter === "all" || t.customer_id === clientFilter)
    && matchesSearch(deferred, [t.driver?.full_name, t.driver?.employee_code, vMap.get(t.vehicle_id ?? "")?.vehicle_number, t.from_location, t.to_location, t.purpose, t.passengers, t.customer?.name, t.unit?.name]));
  const shown = tab === "all" ? base : base.filter((t) => t.status === tab);
  const count = (s: TripStatus) => base.filter((t) => t.status === s).length;
  const todayCount = trips.filter((t) => t.trip_date === today && t.status !== "cancelled").length;

  useEffect(() => {
    if (!focusTrip || !trips.length) return;
    const el = document.getElementById(`trip-${focusTrip}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusTrip, trips.length]);

  const invalidate = () => void qc.invalidateQueries({ queryKey: QK });

  return (
    <div className="space-y-4">
      <PageHeader
        title={TRANSPORT.trips}
        description="Book a trip, see who is free, and follow it until the driver finishes."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.trips }]}
        primaryAction={canEdit ? { label: "Book trip", icon: Plus, onClick: () => setBooking({}) } : undefined}
        kpis={
          <>
            <PageStat label="Today" value={todayCount.toLocaleString("en-IN")} icon={CalendarClock} onClick={() => { setFrom(today); setTo(today); setTab("all"); }} />
            <PageStat label="Waiting for driver" value={count("pending").toLocaleString("en-IN")} onClick={() => setTab("pending")} />
            <PageStat label="In transit" value={count("started").toLocaleString("en-IN")} onClick={() => setTab("started")} />
            <PageStat label="Declined: needs a driver" value={count("declined").toLocaleString("en-IN")} tone={count("declined") ? "destructive" : undefined} onClick={() => setTab("declined")} />
          </>
        }
      />
      <RegisterCard
        title="Trip register"
        subtitle={`${from ? fmtDate(from) : "Any date"} → ${to ? fmtDate(to) : "upcoming"} · newest first`}
        tabs={<RegisterTabs label="Trip status" value={tab} onChange={(v) => setTab(v as "all" | TripStatus)} items={STATUS_TABS.map((s) => ({ value: s.value, label: s.label, count: s.value === "all" ? base.length : count(s.value) }))} />}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={driverFilter} onValueChange={setDriverFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44"><SelectValue placeholder="All drivers" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All drivers</SelectItem>{drivers.map(([id, n]) => <SelectItem key={id} value={id}>{n}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44"><SelectValue placeholder="All vehicles" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All vehicles</SelectItem>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{vehicleLabel(v)}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={clientFilter} onValueChange={setClientFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44"><SelectValue placeholder="All clients" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All clients</SelectItem>{(placesQ.data?.customers ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
            <Input type="date" aria-label="From date" className="h-10 w-full rounded-full sm:w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" aria-label="To date" className="h-10 w-full rounded-full sm:w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        }
        search={<RegisterSearch value={search} onChange={setSearch} placeholder="Search driver, vehicle, place or passenger" />}
        count={`${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "trip" : "trips"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead><tr className="border-b border-border text-[12px] text-muted-foreground">
              {["Vehicle · driver", "When", "Job", "From → To", "Status", "Km", "Fuel", ""].map((h, i) => <th key={h || i} className="px-4 py-3 font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {shown.map((t) => {
                const v = vMap.get(t.vehicle_id ?? "");
                const active = ACTIVE_TRIP_STATUSES.includes(t.status);
                return (
                  <tr key={t.id} id={`trip-${t.id}`} onClick={() => setViewing(t)} className={`cursor-pointer border-t border-border hover:bg-secondary/60 ${focusTrip === t.id ? "bg-accent/10 ring-2 ring-inset ring-accent" : ""}`}>
                    <td data-label="Vehicle · driver" className="px-4 py-3"><RegisterNameCell keepName name={v?.vehicle_number ?? "No vehicle"} secondary={[t.driver?.full_name, t.driver?.employee_code].filter(Boolean).join(" · ") || undefined} /></td>
                    <td data-label="When" className="px-4 py-3 whitespace-nowrap tabular-nums">{fmtDate(t.trip_date)}<span className="block text-[12px] text-muted-foreground">{[hhmm(t.start_time), hhmm(t.end_time)].filter(Boolean).join(" – ") || "Time not set"}</span></td>
                    <td data-label="Job" className="px-4 py-3">{tripKindLabel(t.trip_kind)}<span className="block text-[12px] text-muted-foreground">{[tripPurposeLabel(t.purpose_kind), t.customer?.name, t.unit?.name, t.purpose].filter(Boolean).join(" · ")}</span></td>
                    <td data-label="From → To" className="px-4 py-3">{tripRoute(t.from_location, t.to_location)}{t.passengers && <span className="block text-[12px] text-muted-foreground">{t.passengers}</span>}</td>
                    <td data-label="Status" className="px-4 py-3">
                      <Badge variant="outline" className={statusClass(t.status)}>{tripStage(t)}</Badge>
                      {t.status === "declined" && t.decline_reason && <span className="mt-1 block text-[12px] text-destructive">{t.decline_reason}</span>}
                    </td>
                    <td data-label="Km" className="px-4 py-3 whitespace-nowrap tabular-nums">{tripKmText(t) || "—"}</td>
                    <td data-label="Fuel" className="px-4 py-3 whitespace-nowrap tabular-nums">{fuelText(moneyQ.data?.get(t.id)) || "—"}</td>
                    <td data-label="Actions" data-col="actions" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {canEdit && t.status === "declined" && (
                          <Button size="sm" className="rounded-full" onClick={() => setBooking({ ...t, driver_id: "", vehicle_id: t.vehicle_id })}><RotateCcw className="mr-1.5 h-4 w-4" />Reassign</Button>
                        )}
                        <RowActionsMenu actions={[
                          { label: "View", icon: Eye, onClick: () => setViewing(t) },
                          { label: "Cancel trip", icon: XCircle, destructive: true, hidden: !canEdit || !active, onClick: () => setCancelling(t) },
                          { label: "Book again", icon: RotateCcw, hidden: !canEdit, onClick: () => setBooking({ ...t, id: undefined, trip_date: today }) },
                        ]} />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{tripsQ.error ? "Trips could not be loaded." : tripsQ.isLoading ? "Loading…" : "No trips in this view."}</td></tr>}
            </tbody>
          </table>
        </div>
      </RegisterCard>
      {booking && <BookTripDialog initial={booking} places={placesQ.data} onClose={() => setBooking(null)} onSaved={invalidate} />}
      {viewing && <TripViewDialog trip={trips.find((t) => t.id === viewing.id) ?? viewing} vehicle={vMap.get(viewing.vehicle_id ?? "")?.vehicle_number ?? ""} onClose={() => setViewing(null)} />}
      {cancelling && <CancelDialog trip={cancelling} onClose={() => setCancelling(null)} onSaved={invalidate} />}
    </div>
  );
}

function BookTripDialog({ initial, places, onClose, onSaved }: {
  initial: Partial<Trip>;
  places: Awaited<ReturnType<typeof fetchTripPlaces>> | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<JobKind | "">((initial.trip_kind as JobKind) || "");
  const [purposeKind, setPurposeKind] = useState(initial.purpose_kind ?? "client_visit");
  const [purpose, setPurpose] = useState(initial.purpose ?? "");
  const [customerId, setCustomerId] = useState(initial.customer_id ?? "");
  const [unitId, setUnitId] = useState(initial.unit_id ?? "");
  const [siteSearch, setSiteSearch] = useState("");
  const [passengers, setPassengers] = useState(initial.passengers ?? "");
  const [fromLoc, setFromLoc] = useState(initial.from_location ?? "");
  const [toLoc, setToLoc] = useState(initial.to_location ?? "");
  const [date, setDate] = useState(initial.trip_date && initial.trip_date >= indiaToday() ? initial.trip_date : indiaToday());
  const [start, setStart] = useState(hhmm(initial.start_time));
  const [end, setEnd] = useState(hhmm(initial.end_time));
  const [driverId, setDriverId] = useState(initial.driver_id ?? "");
  const [vehicleId, setVehicleId] = useState(initial.vehicle_id ?? "");
  const [notes, setNotes] = useState(initial.notes ?? "");

  const optionsQ = useQuery({
    queryKey: ["transport", "trip-options", date, start, end],
    enabled: !!date,
    queryFn: () => fetchTripOptions(date, start || null, end || null),
    // A driver who starts duty while the form is open turns green.
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const driverOptions = useMemo(() => optionsQ.data?.drivers ?? [], [optionsQ.data]);
  const driverList = useMemo(() => driverGroups(driverOptions), [driverOptions]);
  const vehicleOptions = optionsQ.data?.vehicles ?? [];
  useAssignedVehicle({ active: !initial.id && !!driverId, driverId, value: vehicleId, onChange: setVehicleId, options: vehicleOptions });
  const chosenDriver = driverOptions.find((d) => d.id === driverId);
  const chosenVehicle = vehicleOptions.find((v) => v.id === vehicleId);

  const sites = (places?.units ?? []).filter((u) => (!customerId || u.customer_id === customerId) && matchesSearch(siteSearch, [u.name, u.code]));

  const form = useFormErrors({
    kind: !kind && "Choose drop only or round trip",
    to: !toLoc.trim() && "Enter where the trip goes",
    date: !date && "Choose the date",
    start: !start && "Enter the start time",
    end: !!end && !!start && end <= start && "End time must be after the start time",
    driver: !driverId ? "Choose the driver" : chosenDriver?.busy_with ? `The driver is on another trip: ${chosenDriver.busy_with}` : null,
    vehicle: !vehicleId ? "Choose the vehicle" : chosenVehicle?.busy_with ? `The vehicle is on another trip: ${chosenVehicle.busy_with}` : null,
  });

  const save = useMutation({
    mutationFn: async () => {
      const row = {
        driver_id: driverId, vehicle_id: vehicleId, trip_date: date, start_time: start, end_time: end || null,
        purpose_kind: purposeKind, purpose: purpose.trim(), customer_id: customerId || null, unit_id: unitId || null,
        passengers: passengers.trim(), from_location: fromLoc.trim(), to_location: toLoc.trim(), trip_kind: kind || null, notes: notes.trim(), status: "pending",
      };
      // Reassign updates the declined trip itself (back to "waiting for driver"),
      // so it leaves the "Declined: needs a driver" list instead of staying there
      // next to a second copy.
      const { error } = initial.id
        ? await supabase.from("driver_trips" as never)
            .update({ ...row, declined_at: null, decline_reason: "", accepted_at: null } as never)
            .eq("id", initial.id)
        : await supabase.from("driver_trips" as never).insert(row as never);
      if (error) throw error;
      void logActivity({ module: "Trips", action: initial.id ? "reassign" : "create", entityType: "driver_trips", entityId: initial.id, entityLabel: toLoc.trim(), details: { trip_date: date, start_time: start, vehicle_id: vehicleId, driver_id: driverId } });
    },
    onSuccess: () => { toast.success("Trip booked. The driver has been told"); onSaved(); onClose(); },
  });

  const chosenState = chosenDriver && DRIVER_STATES.find((x) => x.key === driverState(chosenDriver));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{initial.id ? "Reassign trip" : "Book trip"}</DialogTitle>
          <DialogDescription>Only free drivers and vehicles can be chosen. The driver gets a notice to accept.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="What is the job" required error={form.errors.kind} className="sm:col-span-2"><TripKindPicker value={kind} onChange={setKind} /></FormField>
          <FormField label="Purpose" required>
            <Select value={purposeKind} onValueChange={setPurposeKind}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{TRIP_PURPOSES.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Purpose details"><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Monthly review meeting" /></FormField>
          <FormField label="Client" optional>
            <Select value={customerId || "none"} onValueChange={(v) => { setCustomerId(v === "none" ? "" : v); setUnitId(""); }}>
              <SelectTrigger><SelectValue placeholder="No client" /></SelectTrigger>
              <SelectContent><SelectItem value="none">No client</SelectItem>{(places?.customers ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Site" optional>
            <Select value={unitId || "none"} onValueChange={(v) => {
              const id = v === "none" ? "" : v;
              setUnitId(id);
              const u = places?.units.find((x) => x.id === id);
              if (u?.customer_id && !customerId) setCustomerId(u.customer_id);
              if (u && !toLoc) setToLoc(u.name);
            }}>
              <SelectTrigger><SelectValue placeholder="No site" /></SelectTrigger>
              <SelectContent>
                <div className="p-1"><Input autoFocus={false} value={siteSearch} onChange={(e) => setSiteSearch(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Search site" className="h-8" /></div>
                <SelectItem value="none">No site</SelectItem>
                {sites.slice(0, 200).map((u) => <SelectItem key={u.id} value={u.id}>{u.name}{u.code ? ` · ${u.code}` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="From"><Input value={fromLoc} onChange={(e) => setFromLoc(e.target.value)} placeholder="e.g. Head office" /></FormField>
          <FormField label="To" required error={form.errors.to}><Input value={toLoc} onChange={(e) => setToLoc(e.target.value)} placeholder="Where the trip goes" /></FormField>
          <FormField label="Date" required error={form.errors.date}><Input type="date" min={indiaToday()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField label="Start time" required error={form.errors.start}><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></FormField>
            <FormField label="End time" optional error={form.errors.end}><Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></FormField>
          </div>
          <FormField label="Driver" required error={form.errors.driver}>
            <Select value={driverId} onValueChange={setDriverId}>
              <SelectTrigger><SelectValue placeholder={optionsQ.isLoading ? "Checking who is free…" : "Choose driver"} /></SelectTrigger>
              <SelectContent>
                {driverList.map((g) => (
                  <SelectGroup key={g.key}>
                    <SelectLabel className={cn("text-xs", g.text)}>{g.heading} ({g.drivers.length})</SelectLabel>
                    {g.drivers.map((d) => (
                      <SelectItem key={d.id} value={d.id} disabled={!!d.busy_with} className="group/driver">
                        <span className="flex min-w-0 items-center gap-2">
                          <span aria-hidden="true" className={cn("h-2.5 w-2.5 shrink-0 rounded-full group-data-[highlighted]/driver:ring-2 group-data-[highlighted]/driver:ring-white", g.dot)} />
                          <span className="truncate">{d.full_name}{d.employee_code ? ` · ${d.employee_code}` : ""}</span>
                          <span className={cn("shrink-0 text-xs", g.text, "group-data-[highlighted]/driver:!text-white")}>{d.busy_with ? `On trip: ${d.busy_with}` : g.note}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
            {chosenDriver && chosenState?.key === "absent" && !form.errors.driver && <p className="text-xs text-warning">Has not started duty today. Call before you book.</p>}
          </FormField>
          <FormField label="Vehicle" required error={form.errors.vehicle}>
            <Select value={vehicleId} onValueChange={setVehicleId}>
              <SelectTrigger><SelectValue placeholder="Choose vehicle" /></SelectTrigger>
              <SelectContent>
                {vehicleOptions.map((v) => (
                  <SelectItem key={v.id} value={v.id} disabled={!!v.busy_with}>
                    {vehicleLabel(v)}{v.busy_with ? ` · On another trip: ${v.busy_with}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {chosenVehicle?.busy_with && !form.errors.vehicle && <p className="text-xs text-destructive">On another trip: {chosenVehicle.busy_with}</p>}
          </FormField>
          <FormField label="Passengers" className="sm:col-span-2"><Input value={passengers} onChange={(e) => setPassengers(e.target.value)} placeholder="Names of people travelling" /></FormField>
          <FormField label="Notes for the driver" className="sm:col-span-2"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
        {optionsQ.error && <p className="text-sm text-destructive">Could not check who is free. Try again.</p>}
        <FormFooter
          onCancel={onClose}
          onSubmit={() => form.check() && save.mutate()}
          submitLabel={initial.id ? "Reassign trip" : "Book trip"}
          confirms={form.valid}
          saving={save.isPending}
          error={save.error && errorText(save.error, "Trip could not be booked")}
        />
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ trip, onClose, onSaved }: { trip: Trip; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => tripAction(trip.id, "cancel", reason.trim()),
    onSuccess: () => { toast.success("Trip cancelled. The driver has been told"); onSaved(); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not cancel")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel this trip?</DialogTitle>
          <DialogDescription>{fmtDate(trip.trip_date)} {hhmm(trip.start_time)} → {trip.to_location} · {trip.driver?.full_name ?? "driver"}</DialogDescription>
        </DialogHeader>
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Keep trip</Button>
          <Button variant="destructive" onClick={() => cancel.mutate()} disabled={cancel.isPending}>{cancel.isPending ? "Cancelling…" : "Cancel trip"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
