import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { ProofPhotosButton } from "@/components/transport/ProofPhotos";
import { expenseLabel } from "@/components/transport/expenses/AddExpenseDialog";
import { supabase } from "@/integrations/supabase/client";
import { errorText } from "@/lib/form-copy";
import { clockTime } from "@/lib/map-people";
import { EXPENSE_STATUS_LABEL, rupees, tripKindLabel, tripKmText, tripPurposeLabel, tripRoute, tripStage, type ExpenseStatus, type TripSteps } from "@/lib/transport";
import { fmtDate } from "@/lib/vehicle-helpers";

export type TripMoney = {
  id: string; trip_id: string | null; expense_type: string; amount: number; quantity: number; status: string;
  receipt_photo_url: string; odometer_photo_url: string; pump_photo_url: string; filling_photo_url: string;
};
export const TRIP_VIEW_COLS = "id,vehicle_id,trip_date,start_time,purpose_kind,purpose,passengers,from_location,to_location,status,decline_reason,trip_kind,started_at,reached_at,waiting_at,return_at,completed_at,start_km,end_km,route_km,driver:candidates!driver_id(full_name,employee_code)";
export type TripView = TripSteps & {
  id: string; vehicle_id: string | null; trip_date: string; start_time: string | null; purpose_kind: string; purpose: string; passengers: string;
  from_location: string; to_location: string; decline_reason: string; driver: { full_name: string; employee_code: string | null } | null;
};
/** Fuel and other money the drivers entered on these jobs (only for people who may open Expenses). */
export async function fetchTripMoney(ids: string[]): Promise<Map<string, TripMoney[]>> {
  const out = new Map<string, TripMoney[]>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from("vehicle_fuel_entries" as never)
      .select("id,trip_id,expense_type,amount,quantity,status,receipt_photo_url,odometer_photo_url,pump_photo_url,filling_photo_url")
      .in("trip_id", ids.slice(i, i + 100)).neq("status", "rejected");
    if (error) throw error;
    for (const e of (data as unknown as TripMoney[]) ?? []) if (e.trip_id) out.set(e.trip_id, [...(out.get(e.trip_id) ?? []), { ...e, amount: Number(e.amount), quantity: Number(e.quantity) }]);
  }
  return out;
}
export const moneyProofs = (e: TripMoney) => [
  { label: "Slip", value: e.receipt_photo_url }, { label: "Odometer", value: e.odometer_photo_url },
  { label: "Pump", value: e.pump_photo_url }, { label: "Filling", value: e.filling_photo_url },
];
export const fuelText = (list: TripMoney[] | undefined) => {
  const fuel = (list ?? []).filter((e) => e.expense_type === "fuel");
  if (!fuel.length) return "";
  const litres = fuel.reduce((s, e) => s + Math.round(e.quantity * 100), 0) / 100;
  return `${litres.toLocaleString("en-IN")} L · ${rupees(fuel.reduce((s, e) => s + Math.round(e.amount * 100), 0) / 100)}`;
};

/** One job, read only: who, which car, every step with its time, kilometres, passengers and the fuel put in. */
export function TripViewDialog({ trip, vehicle, onClose }: { trip: TripView; vehicle: string; onClose: () => void }) {
  const money = useQuery({ queryKey: ["transport", "trip-money", trip.id], queryFn: async () => (await fetchTripMoney([trip.id])).get(trip.id) ?? [] });
  const facts: Array<[string, string]> = [
    ["Driver", [trip.driver?.full_name, trip.driver?.employee_code].filter(Boolean).join(" · ")],
    ["Job", tripKindLabel(trip.trip_kind)],
    ["Purpose", [tripPurposeLabel(trip.purpose_kind), trip.purpose].filter(Boolean).join(" · ")],
    ["Passengers", trip.passengers],
    ["Distance", tripKmText(trip) || (trip.status === "completed" ? "Not recorded" : "")],
    ["Odometer", [trip.start_km, trip.end_km].some((k) => k != null) ? `${trip.start_km?.toLocaleString("en-IN") ?? "?"} to ${trip.end_km?.toLocaleString("en-IN") ?? "?"} km` : ""],
    ["Driver's reason", trip.status === "declined" ? trip.decline_reason : ""],
  ];
  const steps: Array<[string, string | null | undefined]> = [["Started", trip.started_at], ["Reached", trip.reached_at], ["Waiting", trip.waiting_at], ["Start return", trip.return_at], ["Completed", trip.completed_at]];
  const done = steps.filter(([, at]) => at);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">{vehicle || "No vehicle"}<Badge variant="outline">{tripStage(trip)}</Badge></DialogTitle>
          <DialogDescription>{fmtDate(trip.trip_date)} · {tripRoute(trip.from_location, trip.to_location)}</DialogDescription>
        </DialogHeader>
        {done.length > 0 && (
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {done.map(([label, at]) => <li key={label} className="rounded-2xl bg-muted/60 px-3 py-2"><span className="block text-xs text-muted-foreground">{label}</span><span className="font-medium tabular-nums">{clockTime(at ?? null)}</span></li>)}
          </ol>
        )}
        <dl className="divide-y divide-border text-sm">
          {facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 break-words text-right">{v}</dd></div>)}
        </dl>
        <section className="space-y-1">
          <h3 className="text-sm font-medium">Fuel and expenses on this job</h3>
          {money.error ? <p className="text-sm text-destructive">{errorText(money.error, "The expenses did not load.")}</p>
            : !money.data?.length ? <p className="text-sm text-muted-foreground">{money.isLoading ? "Loading…" : "None entered."}</p>
            : <ul className="divide-y divide-border text-sm">
                {money.data.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0"><span className="font-medium">{expenseLabel(e.expense_type)}{e.quantity ? ` · ${e.quantity.toLocaleString("en-IN")} L` : ""} · {rupees(e.amount)}</span><span className="block text-xs text-muted-foreground">{EXPENSE_STATUS_LABEL[e.status as ExpenseStatus] ?? e.status}</span></span>
                    <ProofPhotosButton proofs={moneyProofs(e)} title={expenseLabel(e.expense_type)} />
                  </li>
                ))}
              </ul>}
        </section>
      </DialogContent>
    </Dialog>
  );
}
