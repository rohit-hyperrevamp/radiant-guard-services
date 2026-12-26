import { supabase } from "@/integrations/supabase/client";

/** "My reliever has not come": the wait is only recorded, it never changes attendance, pay or invoice. */
export type MyRelieverWait = { duty_end: string; asked_at: string | null; came_at: string | null; told: string[] | null };
export type RelieverWaitRow = {
  id: string; candidate_id: string; person: string | null; person_code: string | null; mobile: string | null;
  unit_id: string | null; unit_code: string | null; unit_name: string | null; duty_end: string; asked_at: string; ended_at: string | null;
};
export const RELIEVER_KEY = ["reliever-wait"] as const;
/** The database accepts it from this long before the duty ends (reliever_not_come). */
const EARLY_MS = 15 * 60_000;

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
};
export const fetchMyRelieverWait = () => rpc<MyRelieverWait | null>("my_reliever_wait");
export const relieverNotCome = () => rpc<MyRelieverWait>("reliever_not_come");
export const relieverCame = (id?: string) => rpc<void>("reliever_came", { _id: id ?? null });
export const fetchRelieverWaits = async () => (await rpc<RelieverWaitRow[] | null>("reliever_waits_for_me")) ?? [];

/** What the guard sees: nothing, the button, or that the officer was told. */
export function relieverStage(w: MyRelieverWait | null | undefined, now: number): "ask" | "waiting" | null {
  if (!w || w.came_at) return null;
  if (w.asked_at) return "waiting";
  return now >= Date.parse(w.duty_end) - EARLY_MS ? "ask" : null;
}
/** Time at the post after the duty ended; never negative. */
export function waitedMs(dutyEnd: string, endedAt: string | null, now: number): number {
  return Math.max(0, (endedAt ? Date.parse(endedAt) : now) - Date.parse(dutyEnd));
}
