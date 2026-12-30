import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Car, Clock3, MapPin } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchTodayPunch } from "@/lib/self-attendance";
import { selfPunchTodayKey } from "@/lib/use-self-punch";
import { tripAction, tripRoute } from "@/lib/transport";
import { errorMessage } from "@/lib/form-copy";

export type Ride = { id: string; trip_date: string; from_location: string; to_location: string; purpose: string; start_time: string | null; status: string; vehicle_id: string | null };

/** The ride that matters now: in transit, else accepted today, else the first one waiting for an answer. */
export function rideNow<T extends Ride>(trips: T[], today: string): T | null {
  return trips.find((t) => t.status === "started") ?? trips.find((t) => t.status === "accepted" && t.trip_date === today) ?? null;
}
const at = (t: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m ?? 0).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

/**
 * The car the transport manager gave: accept it (asked in a pop-up until answered), drive, complete.
 * The driver never chooses a car. The ride turns to "in transit" by itself once the car moves.
 */
export function DriverRide({ driverId, trips, today, carName, onChanged, onAsk }: {
  driverId: string;
  trips: Ride[];
  today: string;
  carName: (id: string | null) => string;
  onChanged: () => void;
  onAsk: (trip: Ride, kind: "decline" | "start" | "complete") => void;
}) {
  const ride = rideNow(trips, today);
  const waiting = trips.find((t) => t.status === "pending" && t.trip_date >= today) ?? null;
  const [later, setLater] = useState<string | null>(null);
  useEffect(() => {
    // "Not now" hides the pop-up for 5 minutes; the card stays.
    if (!later) return;
    const timer = window.setTimeout(() => setLater(null), 5 * 60_000);
    return () => window.clearTimeout(timer);
  }, [later]);
  const punchQ = useQuery({ queryKey: selfPunchTodayKey(driverId), queryFn: () => fetchTodayPunch(driverId), staleTime: 30_000 });
  const onDuty = !!punchQ.data?.check_in_at && !punchQ.data.check_out_at;
  const accept = useMutation({
    mutationFn: (id: string) => tripAction(id, "accept"),
    onSuccess: () => { toast.success("Accepted. Your manager has been told"); onChanged(); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const when = (t: Ride) => [t.trip_date === today ? "Today" : t.trip_date.split("-").reverse().join("/"), at(t.start_time)].filter(Boolean).join(" · ");
  const answer = (t: Ride) => (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <Button type="button" variant="outline" className="h-12 text-base" onClick={() => { setLater(t.id); onAsk(t, "decline"); }}>I can't go</Button>
      <Button type="button" data-no-confirm="true" className="h-12 text-base" disabled={accept.isPending} onClick={() => accept.mutate(t.id)}>{accept.isPending ? "Sending…" : "I accept"}</Button>
    </div>
  );
  const facts = (t: Ride) => (
    <>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{tripRoute(t.from_location, t.to_location)}</span></p>
      <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground"><Clock3 className="h-4 w-4 shrink-0" />{when(t)}</p>
      {t.purpose ? <p className="mt-0.5 text-sm text-muted-foreground">{t.purpose}</p> : null}
    </>
  );
  const head = (label: string, t: Ride) => (
    <div className="flex items-center gap-3">
      <Car className="h-6 w-6 shrink-0 text-primary" />
      <div className="min-w-0"><p className="text-sm text-muted-foreground">{label}</p><p className="truncate text-xl font-semibold">{carName(t.vehicle_id) || "Car"}</p></div>
    </div>
  );
  return (
    <>
      {waiting && (
        <section className="rounded-2xl border border-primary bg-primary/10 p-4 shadow-sm" aria-label="New duty">
          {head("New duty. Can you do it?", waiting)}
          {facts(waiting)}
          {answer(waiting)}
        </section>
      )}
      {ride ? (
        <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm" aria-label="My ride">
          {head(ride.status === "started" ? "In transit with" : "Your car", ride)}
          {facts(ride)}
          {ride.status === "started" ? (
            <Button type="button" data-no-confirm="true" className="mt-3 h-12 w-full text-base" onClick={() => onAsk(ride, "complete")}>Complete ride</Button>
          ) : onDuty ? (
            <Button type="button" data-no-confirm="true" className="mt-3 h-12 w-full text-base" onClick={() => onAsk(ride, "start")}>Start ride</Button>
          ) : (
            <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm">Press Start duty first, then drive.</p>
          )}
        </section>
      ) : !waiting ? (
        <section className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
          <Car className="h-6 w-6 shrink-0 text-muted-foreground" />
          <div className="min-w-0"><p className="text-base font-semibold">No car given yet</p><p className="text-sm text-muted-foreground">Your transport manager gives you the car. You will be told here.</p></div>
        </section>
      ) : null}
      {waiting && later !== waiting.id && (
        <Dialog open onOpenChange={(o) => !o && setLater(waiting.id)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>New duty for you</DialogTitle>
              <DialogDescription>Your transport manager is waiting for your answer.</DialogDescription>
            </DialogHeader>
            <div>{head("Your car", waiting)}{facts(waiting)}{answer(waiting)}</div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
