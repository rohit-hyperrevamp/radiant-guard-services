import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bike,
  Bus,
  Car,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  Route as RouteIcon,
  Send,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TravelRouteMap } from "@/components/field/TravelRouteMap";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { requestLocationPermission } from "@/lib/location-permission";
import { errorText } from "@/lib/form-copy";
import {
  rupees,
  uploadTransportFile,
  EXPENSE_STATUS_LABEL,
  type ExpenseStatus,
} from "@/lib/transport";
import { cn } from "@/lib/utils";
import {
  TRAVEL_VEHICLES,
  computeTrackKm,
  shouldRecordPoint,
  travelClaimAmount,
  travelVehicleLabel,
  type TravelPoint,
  type TravelVehicleType,
} from "@/lib/travel-distance";
import {
  addManualTravel,
  addTravelPoints,
  fetchMyTravelDay,
  fetchTripPoints,
  readQueue,
  removeManualTravel,
  startTravel,
  stopTravel,
  submitTravelDay,
  tripKm,
  writeQueue,
  type TravelDay,
} from "@/lib/field-travel";

const DAY_QK = ["field-travel", "my-day"] as const;
/** Send queued points at least this often, or as soon as this many are waiting. */
const FLUSH_EVERY_MS = 60_000;
const FLUSH_AT_POINTS = 10;

const VEHICLE_ICON: Record<TravelVehicleType, typeof Bike> = {
  bike: Bike,
  car: Car,
  public_transport: Bus,
  other: Navigation,
};
const fmtKm = (km: number) =>
  `${km.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: km < 10 ? 2 : 1 })} km`;
const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";

/**
 * Field officer "Travel" card: start a trip (bike / car / public transport /
 * other), GPS points are recorded while the app is open and sent to the server
 * in batches, the route and live km show on the map; stop the trip; add km by
 * hand. At punch-out (or "Send today's travel", or the nightly fallback) the
 * day becomes ONE claim in Transport → Fuel & Expenses for the transport team
 * to approve or reject — nothing is auto-approved.
 */
export function TravelTracker() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const dayQ = useQuery({
    queryKey: DAY_QK,
    enabled: session,
    queryFn: () => fetchMyTravelDay(),
    refetchInterval: 120_000,
  });
  const day: TravelDay | undefined = dayQ.data;
  const active = day?.active ?? null;
  const locked = !!day?.claim?.status && day.claim.status !== "submitted";

  const [vehicle, setVehicle] = useState<TravelVehicleType>("bike");
  const [busy, setBusy] = useState<"start" | "stop" | "send" | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [livePoints, setLivePoints] = useState<TravelPoint[]>([]);
  const [gpsNote, setGpsNote] = useState<string | null>(null);

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: DAY_QK }), [qc]);

  // Today's tracked trips' stored points (map + km of finished trips).
  const trackedIds = useMemo(
    () => (day?.trips ?? []).filter((t) => t.kind === "tracked").map((t) => t.id),
    [day?.trips],
  );
  const pointsQ = useQuery({
    queryKey: ["field-travel", "points", trackedIds.join(",")],
    enabled: session && trackedIds.length > 0,
    queryFn: () => fetchTripPoints(trackedIds),
  });

  // ------------------------------------------------------------- recording while a trip runs
  const tripRef = useRef<string | null>(null);
  const lastRef = useRef<TravelPoint | null>(null);
  const flushingRef = useRef(false);
  const lastFlushRef = useRef(0);

  const flush = useCallback(
    async (force = false) => {
      const trip = tripRef.current;
      if (!trip || flushingRef.current) return;
      const queued = readQueue(trip);
      if (
        !queued.length ||
        (!force &&
          queued.length < FLUSH_AT_POINTS &&
          Date.now() - lastFlushRef.current < FLUSH_EVERY_MS)
      )
        return;
      flushingRef.current = true;
      try {
        const res = await addTravelPoints(trip, queued);
        const sent = new Set(queued.map((p) => p.at));
        writeQueue(
          trip,
          readQueue(trip).filter((p) => !sent.has(p.at)),
        );
        lastFlushRef.current = Date.now();
        if (res.status !== "active") {
          // Closed on the server (punch-out / day reviewed): stop recording here too.
          tripRef.current = null;
          void refresh();
        }
      } catch {
        /* offline — the queue keeps the points for the next try */
      } finally {
        flushingRef.current = false;
      }
    },
    [refresh],
  );

  useEffect(() => {
    if (!active?.id) {
      tripRef.current = null;
      setLivePoints([]);
      return;
    }
    const trip = active.id;
    tripRef.current = trip;
    lastRef.current = null;
    lastFlushRef.current = Date.now();
    setLivePoints(readQueue(trip));
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsNote("Location is not available on this device — add the km by hand.");
      return;
    }
    let watchId: number | null = null;
    let cancelled = false;
    void requestLocationPermission().then((state) => {
      if (cancelled) return;
      if (state === "denied")
        setGpsNote("Location is off for Radiant. Turn it on to record the route.");
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          setGpsNote(null);
          const p: TravelPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy ?? null,
            at: pos.timestamp || Date.now(),
          };
          if (!tripRef.current || !shouldRecordPoint(lastRef.current, p)) return;
          lastRef.current = p;
          writeQueue(trip, [...readQueue(trip), p]);
          setLivePoints((prev) => [...prev, p]);
          void flush();
        },
        (err) =>
          setGpsNote(
            err.code === err.PERMISSION_DENIED
              ? "Location is off for Radiant. Turn it on to record the route."
              : "Waiting for GPS…",
          ),
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
      );
    });
    const timer = window.setInterval(() => void flush(), FLUSH_EVERY_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush(true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [active?.id, flush]);

  // ------------------------------------------------------------- figures
  const storedPoints = useMemo(() => pointsQ.data ?? [], [pointsQ.data]);
  const routePoints = useMemo(() => {
    const live = active ? livePoints.map((p) => ({ ...p, trip_id: active.id })) : [];
    const liveAt = new Set(live.map((p) => p.at));
    return [
      ...storedPoints.filter((p) => !(active && p.trip_id === active.id && liveAt.has(p.at))),
      ...live,
    ].sort((a, b) => a.at - b.at);
  }, [storedPoints, livePoints, active]);

  const activeKm = useMemo(() => {
    if (!active) return 0;
    return computeTrackKm(routePoints.filter((p) => p.trip_id === active.id)).km;
  }, [routePoints, active]);

  const kmByType = useMemo(() => {
    const m: Partial<Record<TravelVehicleType, number>> = {};
    for (const t of day?.trips ?? []) {
      const km = active && t.id === active.id ? activeKm : tripKm(t);
      m[t.vehicle_type] = (m[t.vehicle_type] ?? 0) + km;
    }
    return m;
  }, [day?.trips, active, activeKm]);
  const totalKm = Object.values(kmByType).reduce((s, v) => s + (v ?? 0), 0);
  const estimate = travelClaimAmount(kmByType, day?.rates ?? {});
  const claim = day?.claim ?? null;
  const endedTrips = (day?.trips ?? []).filter((t) => t.status === "ended");

  // ------------------------------------------------------------- actions
  const onStart = async () => {
    setBusy("start");
    try {
      const state = await requestLocationPermission();
      if (state === "denied")
        toast.warning(
          "Location is off — the trip starts, but turn location on so the route is recorded.",
        );
      await startTravel(vehicle);
      toast.success("Trip started. Keep Radiant open while you travel.");
      await refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not start the trip"));
    } finally {
      setBusy(null);
    }
  };

  const onStop = async () => {
    if (!active) return;
    setBusy("stop");
    try {
      tripRef.current = null;
      const res = await stopTravel(active.id, readQueue(active.id));
      writeQueue(active.id, []);
      toast.success(`Trip ended · ${fmtKm(Number(res.km) || 0)}`);
      await refresh();
      void qc.invalidateQueries({ queryKey: ["field-travel", "points"] });
    } catch (e) {
      tripRef.current = active.id;
      toast.error(errorText(e, "Could not end the trip — try again"));
    } finally {
      setBusy(null);
    }
  };

  const onSend = async () => {
    setBusy("send");
    try {
      if (active) {
        await stopTravel(active.id, readQueue(active.id));
        writeQueue(active.id, []);
      }
      await submitTravelDay();
      toast.success("Today's travel was sent to the transport team.");
      await refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not send today's travel"));
    } finally {
      setBusy(null);
    }
  };

  const onRemove = async (id: string) => {
    try {
      await removeManualTravel(id);
      await refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not remove the entry"));
    }
  };

  if (!session) return null;

  return (
    <section
      className="overflow-hidden rounded-[var(--r-card)] border border-border/60 bg-card"
      aria-label="Travel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <RouteIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
              Travel
            </div>
            <h2 className="text-sm font-bold text-foreground sm:text-base">
              Today · {fmtKm(totalKm)}
              {estimate != null && totalKm > 0 ? (
                <span className="font-medium text-muted-foreground"> · {rupees(estimate)}</span>
              ) : null}
            </h2>
          </div>
        </div>
        {claim?.status ? (
          <span
            className={cn(
              "rounded-full px-2.5 py-1 text-[11px] font-semibold",
              claim.status === "rejected"
                ? "bg-destructive/10 text-destructive"
                : claim.status === "submitted"
                  ? "bg-warning/15 text-warning"
                  : "bg-success/15 text-success",
            )}
          >
            {EXPENSE_STATUS_LABEL[claim.status as ExpenseStatus] ?? claim.status}
          </span>
        ) : null}
      </div>

      <div className="space-y-3 p-4">
        {dayQ.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : dayQ.error ? (
          <p className="text-sm text-muted-foreground">Travel is not available right now.</p>
        ) : (
          <>
            {active ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span
                      className="mr-2 inline-flex h-2 w-2 animate-pulse rounded-full bg-success"
                      aria-hidden
                    />
                    On the way by <b>{travelVehicleLabel(active.vehicle_type)}</b> since{" "}
                    {fmtTime(active.started_at)}
                    <div className="text-2xl font-bold tabular-nums">{fmtKm(activeKm)}</div>
                  </div>
                  <Button
                    variant="destructive"
                    className="rounded-full"
                    disabled={busy !== null}
                    onClick={() => void onStop()}
                  >
                    {busy === "stop" ? (
                      <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <Square className="mr-1 h-4 w-4" />
                    )}{" "}
                    Stop trip
                  </Button>
                </div>
                {gpsNote && <p className="text-xs text-warning">{gpsNote}</p>}
                <p className="text-[11px] text-muted-foreground">
                  Keep Radiant open while you travel — the route is recorded only while the app is
                  open.
                </p>
              </div>
            ) : locked ? (
              <p className="text-sm text-muted-foreground">
                Today's travel was already reviewed by the transport team.
              </p>
            ) : (
              <div className="space-y-3">
                <div
                  className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                  role="radiogroup"
                  aria-label="How are you travelling?"
                >
                  {TRAVEL_VEHICLES.map((v) => {
                    const Icon = VEHICLE_ICON[v.value];
                    return (
                      <button
                        key={v.value}
                        type="button"
                        role="radio"
                        aria-checked={vehicle === v.value}
                        onClick={() => setVehicle(v.value)}
                        className={cn(
                          "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-sm font-medium transition-colors",
                          vehicle === v.value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border/60 hover:bg-muted",
                        )}
                      >
                        <Icon className="h-4 w-4" /> {v.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    className="rounded-full"
                    disabled={busy !== null}
                    onClick={() => void onStart()}
                  >
                    {busy === "start" ? (
                      <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <Navigation className="mr-1 h-4 w-4" />
                    )}{" "}
                    Start trip
                  </Button>
                  <Button
                    variant="outline"
                    className="rounded-full"
                    disabled={busy !== null}
                    onClick={() => setManualOpen(true)}
                  >
                    <Plus className="mr-1 h-4 w-4" /> Add km by hand
                  </Button>
                </div>
              </div>
            )}

            {routePoints.length > 0 && (
              <TravelRouteMap points={routePoints} follow={!!active} className="h-56 sm:h-64" />
            )}

            {(day?.trips.length ?? 0) > 0 && (
              <ul className="divide-y divide-border/60 rounded-2xl border border-border/60 text-sm">
                {day!.trips.map((t) => {
                  const Icon = VEHICLE_ICON[t.vehicle_type] ?? Navigation;
                  const km = active && t.id === active.id ? activeKm : tripKm(t);
                  return (
                    <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 truncate">
                          {travelVehicleLabel(t.vehicle_type)} ·{" "}
                          {t.kind === "manual"
                            ? "entered by hand"
                            : `${fmtTime(t.started_at)}${t.ended_at ? `–${fmtTime(t.ended_at)}` : " – now"}`}
                          {t.note ? (
                            <span className="text-muted-foreground"> · {t.note}</span>
                          ) : null}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 tabular-nums">
                        {fmtKm(km)}
                        {t.kind === "manual" && !locked && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 rounded-full"
                            data-icon-only
                            aria-label="Remove entry"
                            onClick={() => void onRemove(t.id)}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}

            {claim ? (
              <p className="text-xs text-muted-foreground">
                {claim.status === "submitted"
                  ? `Sent to the transport team · ${fmtKm(Number(claim.total_km) || 0)}${claim.amount != null ? ` · ${rupees(Number(claim.amount))}` : " · amount set by the transport team"}. New trips today are added to it.`
                  : claim.status === "rejected"
                    ? `Rejected${claim.reject_reason ? ` — ${claim.reject_reason}` : ""}`
                    : `${fmtKm(Number(claim.total_km) || 0)}${claim.amount != null ? ` · ${rupees(Number(claim.amount))}` : ""}`}
              </p>
            ) : endedTrips.length > 0 || active ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {estimate == null && totalKm > 0
                    ? "No per-km rate is set for this vehicle yet — the transport team decides the amount. "
                    : ""}
                  Sent automatically when you punch out.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  disabled={busy !== null || totalKm <= 0}
                  onClick={() => void onSend()}
                >
                  {busy === "send" ? (
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="mr-1 h-4 w-4" />
                  )}{" "}
                  Send today's travel
                </Button>
              </div>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <MapPin className="h-3.5 w-3.5" /> Start a trip when you set off — the km go to the
                transport team for fuel reimbursement.
              </p>
            )}
          </>
        )}
      </div>

      <ManualTravelDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        defaultVehicle={vehicle}
        onSaved={() => void refresh()}
      />
    </section>
  );
}

function ManualTravelDialog({
  open,
  onOpenChange,
  defaultVehicle,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultVehicle: TravelVehicleType;
  onSaved: () => void;
}) {
  const [km, setKm] = useState("");
  const [vehicle, setVehicle] = useState<TravelVehicleType>(defaultVehicle);
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) {
      setKm("");
      setNote("");
      setFile(null);
      setVehicle(defaultVehicle);
    }
  }, [open, defaultVehicle]);
  const kmNum = Number(km);
  const valid = Number.isFinite(kmNum) && kmNum >= 0.1 && kmNum <= 500;

  const save = async () => {
    setSaving(true);
    try {
      const proof = file ? await uploadTransportFile(file, "travel-proof", { kind: "me" }) : "";
      await addManualTravel({
        km: Math.round(kmNum * 100) / 100,
        vehicle_type: vehicle,
        proof_path: proof,
        note: note.trim(),
      });
      toast.success("Travel added");
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast.error(errorText(e, "Could not add the travel"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add km by hand</DialogTitle>
          <DialogDescription>
            For travel today that was not tracked. A photo of the odometer or a ticket helps the
            transport team approve it.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            role="radiogroup"
            aria-label="Vehicle"
          >
            {TRAVEL_VEHICLES.map((v) => (
              <button
                key={v.value}
                type="button"
                role="radio"
                aria-checked={vehicle === v.value}
                onClick={() => setVehicle(v.value)}
                className={cn(
                  "rounded-2xl border px-3 py-2 text-sm",
                  vehicle === v.value
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border/60 hover:bg-muted",
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div>
            <Label htmlFor="travel-km">Kilometres</Label>
            <Input
              id="travel-km"
              type="number"
              inputMode="decimal"
              min={0.1}
              max={500}
              step="0.1"
              value={km}
              onChange={(e) => setKm(e.target.value)}
              placeholder="e.g. 18.5"
            />
          </div>
          <div>
            <Label htmlFor="travel-proof">Odometer photo / receipt (optional)</Label>
            <Input
              id="travel-proof"
              type="file"
              accept="image/*,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div>
            <Label htmlFor="travel-note">Note (optional)</Label>
            <Textarea
              id="travel-note"
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Site visit Bhiwandi and back"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || !valid}>
            {saving ? "Saving…" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
