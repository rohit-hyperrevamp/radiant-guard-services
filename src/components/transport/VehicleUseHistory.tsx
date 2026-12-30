import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ProofPhotosButton } from "@/components/transport/ProofPhotos";
import { TRIP_VIEW_COLS, TripViewDialog, fetchTripMoney, fuelText, moneyProofs, type TripView } from "@/components/transport/TripViewDialog";
import { supabase } from "@/integrations/supabase/client";
import { errorText } from "@/lib/form-copy";
import { clockTime } from "@/lib/map-people";
import { tripKmText, tripRoute, tripStage } from "@/lib/transport";
import { fmtDate } from "@/lib/vehicle-helpers";

/** Who used this car, for what, how far, and the fuel put in with its slip. Latest 30 jobs; a row opens the whole job. */
export function VehicleUseHistory({ vehicleId, vehicleNumber }: { vehicleId: string; vehicleNumber: string }) {
  const [view, setView] = useState<TripView | null>(null);
  const q = useQuery({
    queryKey: ["transport", "vehicle-use", vehicleId],
    queryFn: async () => {
      const { data, error } = await supabase.from("driver_trips" as never).select(TRIP_VIEW_COLS).eq("vehicle_id", vehicleId)
        .not("status", "in", "(declined,cancelled)").order("trip_date", { ascending: false }).order("start_time", { ascending: false, nullsFirst: false }).limit(30);
      if (error) throw error;
      const trips = (data as unknown as TripView[]) ?? [];
      return { trips, money: await fetchTripMoney(trips.map((t) => t.id)).catch(() => new Map<string, never>()) };
    },
  });
  if (q.error) return <p className="text-sm text-destructive">{errorText(q.error, "The history did not load.")}</p>;
  if (!q.data?.trips.length) return <p className="text-sm text-muted-foreground">{q.isLoading ? "Loading…" : "No job with this car yet."}</p>;
  return (
    <>
      <ul className="divide-y divide-border text-sm">
        {q.data.trips.map((t) => {
          const money = q.data.money.get(t.id) ?? [];
          return (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setView(t)}>
                <span className="block truncate font-medium">{t.driver?.full_name ?? "Driver"} · {tripRoute(t.from_location, t.to_location)}</span>
                <span className="block text-xs text-muted-foreground">
                  {[fmtDate(t.trip_date), [clockTime(t.started_at), clockTime(t.completed_at)].filter(Boolean).join(" to "), tripStage(t), tripKmText(t), fuelText(money) && `Fuel ${fuelText(money)}`].filter(Boolean).join(" · ")}
                </span>
              </button>
              {money.length > 0 && <ProofPhotosButton proofs={money.flatMap(moneyProofs)} title={`${vehicleNumber} · ${fmtDate(t.trip_date)}`} />}
            </li>
          );
        })}
      </ul>
      {view && <TripViewDialog trip={view} vehicle={vehicleNumber} onClose={() => setView(null)} />}
    </>
  );
}
