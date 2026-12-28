import { supabase } from "@/integrations/supabase/client";
import type { Geo } from "@/lib/self-attendance";

/**
 * OT duty (owner 28-Dec): a guard does OT only when the field officer assigned an OT duty. It is started and ended on
 * its own card, after the normal duty has ended; the database (`ot_duty_start` / `ot_duty_end`) checks time, place and
 * photo and writes the OT on the sheet of that site.
 */
export type MyOtDuty = {
  id: string; unit_id: string; unit_code: string | null; unit_name: string | null; address: string | null; role: string | null;
  ot_hours: number; date: string; starts_at: string; opens_at: string; ends_at: string; in_at: string | null; out_at: string | null;
  regular_open: boolean; require_selfie: boolean;
};
export const MY_OT_DUTY_KEY = ["my-ot-duty"] as const;

export type OtDutyStage = "early" | "endRegular" | "ready" | "running" | "done" | "over";
export function otDutyStage(d: Pick<MyOtDuty, "opens_at" | "ends_at" | "in_at" | "out_at" | "regular_open">, now: number): OtDutyStage {
  if (d.out_at) return "done";
  if (d.in_at) return "running";
  if (now >= Date.parse(d.ends_at)) return "over";
  if (now < Date.parse(d.opens_at)) return "early";
  return d.regular_open ? "endRegular" : "ready";
}

const call = async <T,>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
};
export const fetchMyOtDuty = () => call<MyOtDuty | null>("my_ot_duty");
const args = (id: string, geo: Geo | null, photo: string | null) => ({ _id: id, _lat: geo?.lat ?? null, _lng: geo?.lng ?? null, _accuracy: geo?.accuracy ?? null, _photo: photo });
export const startOtDuty = (id: string, geo: Geo | null, photo: string | null) => call<string>("ot_duty_start", args(id, geo, photo));
export const endOtDuty = (id: string, geo: Geo | null, photo: string | null) => call<string>("ot_duty_end", args(id, geo, photo));
