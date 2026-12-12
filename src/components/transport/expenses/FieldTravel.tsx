// Field travel claims inside Transport → Fuel & Expenses: per-km rate settings
// and the "View route" map for a claim. Approve / reject stays on the shared
// expense review path (transport_review_expenses).
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TravelRouteMap } from "@/components/field/TravelRouteMap";
import { errorText } from "@/lib/form-copy";
import { openTransportFile, rupees } from "@/lib/transport";
import { TRAVEL_VEHICLES, travelVehicleLabel, type TravelVehicleType } from "@/lib/travel-distance";
import {
  fetchTravelRates,
  fetchTripPoints,
  fetchTripsForClaim,
  setTravelRate,
  tripKm,
  type TravelClaim,
} from "@/lib/field-travel";

export const TRAVEL_RATES_QK = ["transport", "travel-rates"] as const;

const kmText = (v: number | string | null | undefined) =>
  `${(Number(v) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km`;

/** One line for a claim: "23.4 km · Bike 20 km @ ₹3.50, Car 3.4 km (no rate)". */
export function travelClaimSummary(c: TravelClaim): string {
  const parts = (c.breakdown ?? []).map(
    (b) =>
      `${travelVehicleLabel(b.vehicle_type)} ${kmText(b.km)}${b.rate != null ? ` @ ₹${Number(b.rate).toLocaleString("en-IN")}/km` : " (no rate)"}`,
  );
  return [kmText(c.total_km), ...parts].join(" · ");
}

/** Per-km rates by vehicle type. Blank = no rate (claims go with km only). Edit needs Fuel & Expenses Edit. */
export function TravelRatesDialog({
  open,
  onOpenChange,
  canEdit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const ratesQ = useQuery({ queryKey: TRAVEL_RATES_QK, enabled: open, queryFn: fetchTravelRates });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open || !ratesQ.data) return;
    const d: Record<string, string> = {};
    for (const r of ratesQ.data)
      d[r.vehicle_type] = r.rate_per_km == null ? "" : String(Number(r.rate_per_km));
    setDraft(d);
  }, [open, ratesQ.data]);

  const saved = useMemo(
    () =>
      new Map(
        (ratesQ.data ?? []).map((r) => [
          r.vehicle_type,
          r.rate_per_km == null ? "" : String(Number(r.rate_per_km)),
        ]),
      ),
    [ratesQ.data],
  );
  const invalid = Object.values(draft).some(
    (v) => v.trim() !== "" && !(Number(v) >= 0 && Number(v) <= 1000),
  );

  const save = async () => {
    setSaving(true);
    try {
      for (const v of TRAVEL_VEHICLES) {
        const next = (draft[v.value] ?? "").trim();
        if (next === (saved.get(v.value) ?? "")) continue;
        await setTravelRate(v.value, next === "" ? null : Math.round(Number(next) * 100) / 100);
      }
      toast.success('Travel rates saved. Waiting claims use them after "Apply rates".');
      void qc.invalidateQueries({ queryKey: TRAVEL_RATES_QK });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Could not save the rates"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Field travel rates</DialogTitle>
          <DialogDescription>
            Fuel reimbursement per kilometre for field officers' own travel. Leave a rate blank and
            those claims arrive with km only — you set the amount by adding a rate and pressing
            "Apply rates" on the claim.
          </DialogDescription>
        </DialogHeader>
        {ratesQ.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : ratesQ.error ? (
          <p className="text-sm text-destructive">Rates could not be loaded.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {TRAVEL_VEHICLES.map((v) => (
              <div key={v.value}>
                <Label htmlFor={`rate-${v.value}`}>{v.label} · ₹ per km</Label>
                <Input
                  id={`rate-${v.value}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1000}
                  step="0.01"
                  disabled={!canEdit}
                  value={draft[v.value] ?? ""}
                  placeholder="Not set"
                  onChange={(e) => setDraft((d) => ({ ...d, [v.value]: e.target.value }))}
                />
              </div>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {canEdit ? "Cancel" : "Close"}
          </Button>
          {canEdit && (
            <Button onClick={() => void save()} disabled={saving || invalid || !ratesQ.data}>
              {saving ? "Saving…" : "Save rates"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Officer's day: trips, km, rate, amount and the recorded route on the map. */
export function TravelRouteDialog({
  claim,
  officer,
  onClose,
}: {
  claim: TravelClaim | null;
  officer: string;
  onClose: () => void;
}) {
  const tripsQ = useQuery({
    queryKey: ["transport", "travel-trips", claim?.id ?? ""],
    enabled: !!claim,
    queryFn: () => fetchTripsForClaim(claim!),
  });
  const trackedIds = (tripsQ.data ?? []).filter((t) => t.kind === "tracked").map((t) => t.id);
  const pointsQ = useQuery({
    queryKey: ["transport", "travel-points", trackedIds.join(",")],
    enabled: trackedIds.length > 0,
    queryFn: () => fetchTripPoints(trackedIds),
  });
  const points = pointsQ.data ?? [];
  return (
    <Dialog
      open={!!claim}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent className="max-w-3xl sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {officer} · travel on{" "}
            {claim
              ? new Date(`${claim.travel_date}T00:00:00`).toLocaleDateString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })
              : ""}
          </DialogTitle>
          <DialogDescription>
            {claim
              ? `${travelClaimSummary(claim)} · ${claim.amount != null ? rupees(Number(claim.amount)) : "amount not set (no rate)"} · ${claim.point_count} GPS points`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {trackedIds.length > 0 &&
          (pointsQ.isLoading ? (
            <div className="h-72 animate-pulse rounded-2xl bg-muted" />
          ) : points.length ? (
            <TravelRouteMap points={points} className="h-72 sm:h-96" />
          ) : (
            <p className="text-sm text-muted-foreground">
              No GPS points were recorded for the tracked trips.
            </p>
          ))}
        {tripsQ.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading trips…</p>
        ) : (
          <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-2xl border border-border/60 text-sm">
            {(tripsQ.data ?? []).map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <span className="min-w-0">
                  {travelVehicleLabel(t.vehicle_type as TravelVehicleType)} ·{" "}
                  {t.kind === "manual"
                    ? "entered by hand"
                    : `tracked ${new Date(t.started_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}${t.ended_at ? `–${new Date(t.ended_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : ""} · ${t.point_count} points`}
                  {t.note ? <span className="text-muted-foreground"> · {t.note}</span> : null}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {kmText(tripKm(t))}
                  {t.proof_path && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 rounded-full px-2 text-[12px]"
                      onClick={() =>
                        void openTransportFile(t.proof_path).catch(() =>
                          toast.error("Proof could not be opened"),
                        )
                      }
                    >
                      Proof
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
