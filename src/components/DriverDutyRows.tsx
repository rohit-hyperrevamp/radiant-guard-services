import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BellRing, Car, MapPin, Phone } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, useFormErrors } from "@/components/FormField";
import { FormFooter } from "@/components/FormFooter";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { clockTime, timeAgo } from "@/lib/map-people";
import { TripKindPicker, type JobKind } from "@/components/transport/TripKindPicker";
import { TRIP_VIEW_COLS, TripViewDialog, type TripView } from "@/components/transport/TripViewDialog";
import { fetchTripOptions, indiaToday, remindDriver, tripKindLabel, tripKmText, tripRoute, tripStage } from "@/lib/transport";
import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { errorMessage, errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";
import { locationFreshness, type WorkPerson } from "@/lib/work-location";

type Tone = "wait" | "bad" | "go" | "ok" | "none";
/** One line the transport manager reads: what the driver has answered and is doing. */
export function driverState(p: WorkPerson, trip?: TripView): { label: string; detail: string; tone: Tone } {
  const route = tripRoute(p.trip_from, p.trip_to);
  switch (p.trip_id ? p.trip_status : null) {
    case "pending": return { label: "Not accepted yet", detail: [`Told ${timeAgo(p.trip_assigned_at ?? null) ?? ""}`.trim(), route].join(" · "), tone: "wait" };
    case "declined": return { label: "Cannot go", detail: [p.trip_reason, route].filter(Boolean).join(" · "), tone: "bad" };
    case "accepted": return { label: "Accepted", detail: [clockTime(p.trip_accepted_at ?? null), route, p.check_in_at ? null : "Duty not started"].filter(Boolean).join(" · "), tone: "ok" };
    case "started": return { label: trip ? tripStage(trip) : "In transit", detail: [`Since ${clockTime(trip?.return_at ?? trip?.waiting_at ?? trip?.reached_at ?? p.trip_started_at ?? null) ?? ""}`.trim(), route].join(" · "), tone: "go" };
    case "completed": return { label: "Ride completed", detail: [clockTime(p.trip_completed_at ?? null), trip && tripKmText(trip), route].filter(Boolean).join(" · "), tone: "ok" };
    default: return { label: "No car given", detail: p.check_in_at && !p.check_out_at ? "On duty" : p.check_out_at ? "Duty ended" : "Duty not started", tone: "none" };
  }
}
const TONE: Record<Tone, string> = {
  wait: "border-transparent bg-warning/15 text-warning",
  bad: "border-transparent bg-destructive/15 text-destructive",
  go: "border-transparent bg-primary/15 text-primary",
  ok: "border-transparent bg-secondary text-foreground",
  none: "text-muted-foreground",
};

/** Drivers under the map: car, answer, ride, and what the manager can do about it. */
export function DriverDutyRows({ people, today, canAssign, onLive, onChanged }: {
  people: WorkPerson[];
  today: boolean;
  canAssign: boolean;
  onLive: (p: WorkPerson) => void;
  onChanged: () => void;
}) {
  const [assign, setAssign] = useState<WorkPerson | null>(null);
  const [view, setView] = useState<TripView | null>(null);
  const ids = people.flatMap((p) => (p.trip_id ? [p.trip_id] : [])).sort();
  const stamp = people.map((p) => `${p.trip_status ?? ""}${p.located_at ?? ""}`).join();
  const tripsQ = useQuery({
    queryKey: ["transport", "driver-jobs", ids.join(), stamp],
    enabled: ids.length > 0,
    refetchInterval: today ? 30_000 : false,
    placeholderData: (old: Map<string, TripView> | undefined) => old,
    queryFn: async () => {
      const { data, error } = await supabase.from("driver_trips" as never).select(TRIP_VIEW_COLS).in("id", ids);
      if (error) throw error;
      return new Map(((data as unknown as TripView[]) ?? []).map((t) => [t.id, t]));
    },
  });
  const remind = useMutation({
    mutationFn: (p: WorkPerson) => remindDriver(p.trip_id!),
    onSuccess: () => { toast.success("Reminder sent to the driver"); onChanged(); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const quiet = today ? people.filter((p) => p.trip_status === "pending") : [];
  return (
    <>
      {quiet.length > 0 && (
        <p role="status" className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
          {quiet.length === 1 ? `${quiet[0].full_name} was told but has not accepted yet. Please call.` : `${quiet.length} drivers were told but have not accepted yet. Please call them.`}
        </p>
      )}
      <ul className="grid w-full grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
        {people.map((p) => {
          const trip = p.trip_id ? tripsQ.data?.get(p.trip_id) : undefined;
          const s = driverState(p, trip);
          const onDuty = !!p.check_in_at && !p.check_out_at;
          const live = today && onDuty && locationFreshness(p) === "recent";
          const duty = !p.present ? "Not in" : p.check_out_at ? `Duty ended ${clockTime(p.check_out_at) ?? ""}` : p.check_in_at ? `On duty since ${clockTime(p.check_in_at) ?? ""}` : "Present";
          const open = p.trip_status === "pending" || p.trip_status === "accepted" || p.trip_status === "declined";
          return (
            <li key={p.id} className="flex min-w-0 flex-col gap-2 rounded-2xl bg-muted p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.full_name} <span className="text-xs font-normal text-muted-foreground">{p.employee_code}</span></p>
                  <p className="truncate text-sm">{p.trip_id && p.vehicle_number ? p.vehicle_number : "No car"}</p>
                </div>
                <Badge variant="outline" className={cn("shrink-0", TONE[s.tone])}>{s.label}</Badge>
              </div>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                <span className="flex items-center gap-1.5"><span aria-hidden className={cn("h-2 w-2 rounded-full", onDuty ? "bg-success" : "bg-muted-foreground/40")} />{duty}</span>
                {today && onDuty && <span className={live ? "text-success" : "text-muted-foreground"}>{live ? "Live now" : p.located_at ? `Seen ${timeAgo(p.located_at) ?? ""}` : "No location yet"}</span>}
              </p>
              {p.trip_id ? (
                <button type="button" className="text-left text-xs text-muted-foreground underline-offset-2 hover:underline" disabled={!trip} onClick={() => trip && setView(trip)}>
                  {s.detail}{trip?.trip_kind ? ` · ${tripKindLabel(trip.trip_kind)}` : ""}{trip?.passengers ? ` · ${trip.passengers}` : ""}
                </button>
              ) : null}
              <div className="mt-auto flex flex-wrap gap-2">
                {today && canAssign && p.trip_status !== "started" && (
                  <Button type="button" size="sm" data-no-confirm="true" variant={open && p.trip_status !== "declined" ? "outline" : "default"} onClick={() => setAssign(p)}>
                    <Car className="mr-1.5 h-4 w-4" />{p.trip_status === "pending" || p.trip_status === "accepted" ? "Change car" : "Assign car"}
                  </Button>
                )}
                {today && canAssign && p.trip_status === "pending" && (
                  <Button type="button" size="sm" variant="outline" disabled={remind.isPending} onClick={() => remind.mutate(p)}><BellRing className="mr-1.5 h-4 w-4" />Remind</Button>
                )}
                {p.mobile && <Button asChild size="sm" variant="outline"><a href={`tel:${p.mobile}`}><Phone className="mr-1.5 h-4 w-4" />Call</a></Button>}
                {p.check_in_at && <Button type="button" size="sm" variant="outline" onClick={() => onLive(p)}><MapPin className="mr-1.5 h-4 w-4" />{today && !p.check_out_at ? "See live location" : "See route"}</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      {view && <TripViewDialog trip={view} vehicle={people.find((p) => p.trip_id === view.id)?.vehicle_number ?? ""} onClose={() => setView(null)} />}
      {assign && <AssignCarDialog driver={assign} job={assign.trip_id ? tripsQ.data?.get(assign.trip_id) : undefined} onClose={() => setAssign(null)} onSaved={onChanged} />}
    </>
  );
}

function AssignCarDialog({ driver, job, onClose, onSaved }: { driver: WorkPerson; job: TripView | undefined; onClose: () => void; onSaved: () => void }) {
  const [now] = useState(() => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }));
  // The same row is changed while the driver has not driven yet; a finished one gets a new row.
  const change = driver.trip_id && ["pending", "accepted", "declined"].includes(driver.trip_status ?? "") ? driver.trip_id : null;
  const [vehicle, setVehicle] = useState("");
  const [to, setTo] = useState(change ? driver.trip_to ?? "" : "");
  const [kind, setKind] = useState<JobKind | "">(change ? (job?.trip_kind as JobKind) || (driver.trip_to ? "" : "day") : "");
  const [passengers, setPassengers] = useState(change ? job?.passengers ?? "" : "");
  const [start, setStart] = useState(change && driver.trip_start ? driver.trip_start.slice(0, 5) : now);
  const [note, setNote] = useState(change ? driver.trip_purpose ?? "" : "");
  const today = indiaToday();
  const optionsQ = useQuery({ queryKey: ["transport", "assign-car", today, start, change], enabled: !!start, queryFn: () => fetchTripOptions(today, start, null, change) });
  const cars = optionsQ.data?.vehicles ?? [];
  const chosen = cars.find((v) => v.id === vehicle);
  useAssignedVehicle({ active: !change, driverId: driver.id, value: vehicle, onChange: setVehicle, options: cars });
  const current = change ? cars.find((v) => v.vehicle_number === driver.vehicle_number)?.id : undefined;
  useEffect(() => { if (current) setVehicle((v) => v || current); }, [current]);
  const form = useFormErrors({
    car: !vehicle ? "Choose the car" : chosen?.busy_with ? `This car is with someone else: ${chosen.busy_with}` : null,
    kind: !kind && "Choose what the job is",
    to: !!kind && kind !== "day" && !to.trim() && "Enter where to go",
    start: !start && "Enter the time",
  });
  const save = useMutation({
    mutationFn: async () => {
      const row = { vehicle_id: vehicle, trip_date: today, start_time: start, end_time: null, to_location: kind === "day" ? "" : to.trim(), trip_kind: kind === "day" ? null : kind, passengers: passengers.trim(), purpose: note.trim(), status: "pending" };
      const { error } = change
        ? await supabase.from("driver_trips" as never).update({ ...row, accepted_at: null, declined_at: null, decline_reason: "" } as never).eq("id", change)
        : await supabase.from("driver_trips" as never).insert({ ...row, driver_id: driver.id, purpose_kind: "other" } as never);
      if (error) throw error;
    },
    onSuccess: () => { toast.success(`Car given. ${driver.full_name} has been asked to accept`); onSaved(); onClose(); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{change && driver.trip_status !== "declined" ? "Change car" : "Assign car"} · {driver.full_name}</DialogTitle>
          <DialogDescription>The driver is told at once and must accept.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <FormField label="Car" required error={form.errors.car}>
            <Select value={vehicle} onValueChange={setVehicle}>
              <SelectTrigger><SelectValue placeholder={optionsQ.isLoading ? "Checking free cars…" : "Choose car"} /></SelectTrigger>
              <SelectContent>
                {cars.map((v) => (
                  <SelectItem key={v.id} value={v.id} disabled={!!v.busy_with}>{[v.vehicle_number, v.name].filter(Boolean).join(" · ")}{v.busy_with ? ` (busy: ${v.busy_with})` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="What is the job" required error={form.errors.kind}><TripKindPicker withDay value={kind} onChange={setKind} /></FormField>
          {kind !== "day" && <FormField label="Where to" required error={form.errors.to}><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="e.g. Pune airport" /></FormField>}
          <FormField label="Passengers" optional><Input value={passengers} onChange={(e) => setPassengers(e.target.value)} placeholder="Names of people travelling" /></FormField>
          <FormField label="From what time" required error={form.errors.start}><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></FormField>
          <FormField label="Message for the driver" optional><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Call before you reach" /></FormField>
        </div>
        {optionsQ.error && <p className="text-sm text-destructive">Could not check free cars. Try again.</p>}
        <FormFooter onCancel={onClose} onSubmit={() => form.check() && save.mutate()} submitLabel="Give car" confirms={form.valid} saving={save.isPending} error={save.error && errorText(save.error, "The car could not be given")} />
      </DialogContent>
    </Dialog>
  );
}
