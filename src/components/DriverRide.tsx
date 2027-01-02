import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Car, CheckCircle2, Clock3, Flag, Fuel, MapPin, Navigation, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { RingScreen } from "@/components/RingScreen";
import { fetchTodayPunch, formatDistance } from "@/lib/self-attendance";
import { selfPunchTodayKey } from "@/lib/use-self-punch";
import { useRideArrival } from "@/lib/ride-arrival";
import { rideStep, rideSteps, tripAction, tripKindLabel, tripKmText, tripRoute, type RideStep, type TripSteps } from "@/lib/transport";
import { useDriverWords } from "@/lib/driver-words";
import { onRing } from "@/lib/phone-ring";
import { clockTime } from "@/lib/map-people";
import { errorMessage } from "@/lib/form-copy";

export type Ride = TripSteps & { id: string; passengers?: string | null; trip_date: string; from_location: string; to_location: string; purpose: string; start_time: string | null; status: string; vehicle_id: string | null };

/** The ride that matters now: in transit, else accepted today, else the first one waiting for an answer. */
export function rideNow<T extends Ride>(trips: T[], today: string, now = Date.now()): T | null {
  // A ride accepted before midnight and not started yet stays for 12 hours after its start time.
  const late = (t: T) => t.trip_date < today && !!t.start_time && Date.parse(`${t.trip_date}T${t.start_time.slice(0, 5)}:00+05:30`) > now - 12 * 3_600_000;
  return trips.find((t) => t.status === "started") ?? trips.find((t) => t.status === "accepted" && t.trip_date === today) ?? trips.find((t) => t.status === "accepted" && late(t)) ?? null;
}
const STEP_LABEL: Record<RideStep, string> = { reached: "I have reached", waiting: "I am waiting", return: "Start return", complete: "Complete ride" };
const STAGE_HEAD = (t: Ride) => (t.return_at ? "On the way back" : t.waiting_at ? "Waiting there" : t.reached_at ? "Reached" : "In transit with");
const at = (t: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m ?? 0).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

/**
 * The car the transport manager gave: accept it (asked in a pop-up until answered), drive, complete.
 * The driver never chooses a car. The ride turns to "in transit" by itself once the car moves.
 */
export function DriverRide({ driverId, trips, today, carName, onChanged, onAsk, onFuel }: {
  driverId: string;
  trips: Ride[];
  today: string;
  carName: (id: string | null) => string;
  onChanged: () => void;
  onAsk: (trip: Ride, kind: "decline" | "start" | "complete") => void;
  onFuel: (vehicleId: string | null) => void;
}) {
  const { w } = useDriverWords();
  const ride = rideNow(trips, today);
  const waiting = trips.find((t) => t.status === "pending" && t.trip_date >= today) ?? null;
  const [later, setLater] = useState<string | null>(null);
  useEffect(() => {
    // "Not now" hides the pop-up for 5 minutes; the card stays.
    if (!later) return;
    const timer = window.setTimeout(() => setLater(null), 5 * 60_000);
    return () => window.clearTimeout(timer);
  }, [later]);
  useEffect(() => onRing((k) => { if (k === "trip") { setLater(null); onChanged(); } }), // eslint-disable-next-line react-hooks/exhaustive-deps
    []);
  const punchQ = useQuery({ queryKey: selfPunchTodayKey(driverId), queryFn: () => fetchTodayPunch(driverId), staleTime: 30_000 });
  const onDuty = !!punchQ.data?.check_in_at && !punchQ.data.check_out_at;
  const accept = useMutation({
    mutationFn: (id: string) => tripAction(id, "accept"),
    onSuccess: () => { toast.success(w("Accepted. Your manager has been told")); onChanged(); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const step = useMutation({
    mutationFn: (v: { id: string; step: Exclude<RideStep, "complete"> }) => rideStep(v.id, v.step),
    onSuccess: () => onChanged(),
    onError: (e: unknown) => { toast.error(errorMessage(e)); onChanged(); },
  });
  // Going there, or on the way back; while waiting there is nothing to tell.
  const stage = ride?.status !== "started" ? null : ride.return_at ? "back" : !ride.reached_at || ride.trip_kind === "one_way" ? "go" : null;
  const arrived = useRideArrival(ride?.id ?? null, stage);
  const nextStep = ride ? rideSteps(ride)[0] : undefined;
  const askKey = ride && stage && nextStep ? `${ride.id}:${nextStep}` : null;
  const [notYet, setNotYet] = useState<string | null>(null);
  const press = (t: Ride, k: RideStep) => (k === "complete" ? onAsk(t, "complete") : step.mutate({ id: t.id, step: k }));
  const goal = stage === "back" ? "" : arrived.place?.name ?? ride?.to_location.trim() ?? "";
  const done = ride || waiting ? null : [...trips].reverse().find((t) => t.status === "completed" && t.trip_date === today) ?? null;
  const when = (t: Ride) => [t.trip_date === today ? w("Today") : t.trip_date.split("-").reverse().join("/"), at(t.start_time)].filter(Boolean).join(" · ");
  const answer = (t: Ride) => (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <Button type="button" variant="outline" className="h-12 text-base" onClick={() => { setLater(t.id); onAsk(t, "decline"); }}>{w("I can't go")}</Button>
      <Button type="button" data-no-confirm="true" className="h-12 text-base" disabled={accept.isPending} onClick={() => accept.mutate(t.id)}>{accept.isPending ? w("Sending…") : w("I accept")}</Button>
    </div>
  );
  const facts = (t: Ride) => (
    <>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{t.to_location.trim() ? tripRoute(t.from_location, t.to_location) : w("Car for the day")}</span></p>
      {t.trip_kind ? <p className="mt-1.5"><span className="inline-flex rounded-full bg-primary/10 px-2.5 py-0.5 text-sm font-medium text-primary">{w(tripKindLabel(t.trip_kind))}</span></p> : null}
      <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground"><Clock3 className="h-4 w-4 shrink-0" />{when(t)}</p>
      {t.passengers ? <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground"><Users className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{t.passengers}</span></p> : null}
      {t.purpose ? <p className="mt-0.5 text-sm text-muted-foreground">{t.purpose}</p> : null}
    </>
  );
  const head = (label: string, t: Ride) => (
    <div className="flex items-center gap-3">
      <Car className="h-6 w-6 shrink-0 text-primary" />
      <div className="min-w-0"><p className="text-sm text-muted-foreground">{label}</p><p className="truncate text-xl font-semibold">{carName(t.vehicle_id) || "Car"}</p></div>
    </div>
  );
  /** Start, reached, waiting and return times, as far as the job has come. */
  const times = (t: Ride) => {
    const list = ([["Started", t.started_at], ["Reached", t.reached_at], ["Waiting", t.waiting_at], ["Return started", t.return_at], ["Completed", t.completed_at]] as const).filter((x) => x[1]);
    return list.length ? (
      <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-xl bg-muted/60 px-3 py-2 text-sm">
        {list.map(([label, iso]) => <li key={label} className="whitespace-nowrap"><span className="text-muted-foreground">{w(label)}</span> <span className="font-medium tabular-nums">{clockTime(iso ?? null)}</span></li>)}
      </ol>
    ) : null;
  };
  const fuel = (t: Ride) => (
    <Button type="button" variant="outline" data-no-confirm="true" className="mt-3 h-12 w-full text-base" onClick={() => onFuel(t.vehicle_id)}><Fuel className="mr-2 h-5 w-5" />{w("Add fuel")}</Button>
  );
  return (
    <>
      {waiting && (
        <section className="rounded-2xl border border-primary bg-primary/10 p-4 shadow-sm" aria-label="New duty">
          {head(w("New duty. Can you do it?"), waiting)}
          {facts(waiting)}
          {answer(waiting)}
        </section>
      )}
      {ride ? (
        <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm" aria-label="My ride">
          {head(w(ride.status === "started" ? STAGE_HEAD(ride) : "Your car"), ride)}
          {facts(ride)}
          {ride.status === "started" ? (
            <>
              {times(ride)}
              {stage && arrived.near ? (
                <p role="status" className="mt-3 flex items-center gap-2 rounded-xl bg-success/15 px-3 py-2.5 text-base font-semibold text-success"><Flag className="h-5 w-5 shrink-0" />{w("You have reached. Press the button below.")}</p>
              ) : stage && arrived.metres != null ? (
                <p className="mt-3 flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm"><Navigation className="h-4 w-4 shrink-0 text-primary" /><span className="font-semibold tabular-nums">{formatDistance(Math.round(arrived.metres))}</span> {w("left")}</p>
              ) : null}
              <div className="mt-3 grid grid-cols-1 gap-3">
                {rideSteps(ride).map((k, i) => (
                  <Button key={k} type="button" data-no-confirm="true" variant={i ? "outline" : "default"} className="h-14 w-full text-lg" disabled={step.isPending}
                    onClick={() => press(ride, k)}>
                    {w(STEP_LABEL[k])}
                  </Button>
                ))}
              </div>
            </>
          ) : onDuty ? (
            <Button type="button" data-no-confirm="true" className="mt-3 h-12 w-full text-base" onClick={() => onAsk(ride, "start")}>{w("Start ride")}</Button>
          ) : (
            <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm">{w("Press Start duty first, then drive.")}</p>
          )}
          {fuel(ride)}
        </section>
      ) : done ? (
        <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm" aria-label="Completed ride">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-6 w-6 shrink-0 text-success" />
            <div className="min-w-0"><p className="text-sm text-muted-foreground">{w("Completed")}</p><p className="truncate text-xl font-semibold">{[carName(done.vehicle_id), tripKmText(done)].filter(Boolean).join(" · ")}</p></div>
          </div>
          {facts(done)}
          {times(done)}
          {fuel(done)}
        </section>
      ) : !waiting ? (
        <section className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
          <Car className="h-6 w-6 shrink-0 text-muted-foreground" />
          <div className="min-w-0"><p className="text-base font-semibold">{w("No car given yet")}</p><p className="text-sm text-muted-foreground">{w("Your transport manager gives you the car. You will be told here.")}</p></div>
        </section>
      ) : null}
      {ride && nextStep && askKey && arrived.near && notYet !== askKey && !(waiting && later !== waiting.id) && (
        <RingScreen id={askKey} title={w("You have reached")} note={goal || undefined} icon={Flag}
          actions={<>
            <Button type="button" data-no-confirm="true" className="h-14 w-full text-lg" disabled={step.isPending} onClick={() => { setNotYet(askKey); press(ride, nextStep); }}>{w(STEP_LABEL[nextStep])}</Button>
            <Button type="button" variant="ghost" data-no-confirm="true" className="h-11 rounded-full" onClick={() => setNotYet(askKey)}>{w("Not yet")}</Button>
          </>} />
      )}
      {waiting && later !== waiting.id && (
        <RingScreen id={waiting.id} title={w("New duty for you")} note={w("Your transport manager is waiting for your answer.")} icon={Car}
          actions={<>{answer(waiting)}<Button type="button" variant="ghost" className="h-11 rounded-full" onClick={() => setLater(waiting.id)}>{w("Not now")}</Button></>}>
          {head(w("Your car"), waiting)}{facts(waiting)}
        </RingScreen>
      )}
    </>
  );
}
