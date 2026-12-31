import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/lib/use-me";

/** The vehicle a driver keeps for good (owner 31-Dec). Current rows only; `declined` stays until the manager gives another one. */
export type DriverVehicleAssignment = {
  id: string; driver_id: string; vehicle_id: string; status: "pending" | "accepted" | "declined"; reason: string | null; assigned_at: string;
  vehicle: { vehicle_number: string; name: string | null } | null;
};
export const DRIVER_VEHICLES_KEY = ["transport", "driver-vehicles-own"] as const;

export function useDriverVehicles(enabled = true) {
  return useQuery({
    queryKey: DRIVER_VEHICLES_KEY, enabled, staleTime: 30_000,
    queryFn: async (): Promise<DriverVehicleAssignment[]> => {
      const { data, error } = await supabase.from("driver_vehicle_assignments" as never)
        .select("id,driver_id,vehicle_id,status,reason,assigned_at,vehicle:vehicles!vehicle_id(vehicle_number,name)").is("ended_at" as never, null).limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as DriverVehicleAssignment[];
    },
  });
}
/** Vehicle of one driver, for preselecting: given and not rejected. */
export const vehicleOfDriver = (rows: DriverVehicleAssignment[] | undefined, driverId: string | null | undefined) =>
  rows?.find((r) => r.driver_id === driverId && r.status !== "declined")?.vehicle_id ?? "";

/**
 * Preselects a vehicle once per key (the signed-in person's own vehicle, or the chosen driver's). It never replaces a choice
 * already made by hand, and does nothing while an existing record is being edited.
 */
export function useAssignedVehicle({ active, driverId, value, onChange, options }: {
  active: boolean; driverId?: string; value: string; onChange: (id: string) => void; options: ReadonlyArray<{ id: string; busy_with?: string | null }>;
}) {
  const me = useMe();
  const who = driverId ?? me.id ?? "";
  const rows = useDriverVehicles(active).data;
  const auto = useRef<string | null>(null);
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!active) { auto.current = null; done.current = null; return; }
    if (!who || !rows || !options.length || done.current === who) return;
    done.current = who;
    const id = vehicleOfDriver(rows, who);
    const free = options.some((v) => v.id === id && !v.busy_with);
    if (value && value !== auto.current) return;
    if (free) { auto.current = id; onChange(id); }
    else if (value) { auto.current = null; onChange(""); }
  }, [active, who, rows, options, value, onChange]);
}
export const VEHICLE_REJECT_REASONS = ["Vehicle not in good condition", "Already have another vehicle", "Not able to drive this vehicle", "On leave"];
