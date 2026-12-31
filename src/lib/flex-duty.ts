import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Flexible duty (owner 31-Dec): non-billable field officers, operations managers and drivers start at any time, work in
 * several parts, and OT counts only after "Continue". The server decides everything (`flex_duty_tick`); this only shows it.
 * `null` = somebody with the normal rules.
 */
export type FlexDuty = {
  punch_id: string | null;
  /** false = today's duty began before these rules: it keeps the old screens until it ends. */
  tracked: boolean;
  can_start_again: boolean;
  on_duty: boolean;
  done_ms: number;
  part_start: string | null;
  regular_end_at: string | null;
  ot_from: string | null;
  ot_confirmed_at: string | null;
  ask_due_at: string | null;
  ot_ms: number;
  closed_reason: "no_answer" | "midnight" | null;
  parts: Array<{ start: string; end: string | null }>;
};
export const flexDutyKey = (candidateId: string | null) => ["my-flex-duty", candidateId] as const;
const ms = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);

export async function fetchFlexDuty(): Promise<FlexDuty | null> {
  const { data, error } = await supabase.rpc("my_flex_duty" as never);
  if (error) throw error;
  return (data as unknown as FlexDuty | null) ?? null;
}
export const useFlexDuty = (candidateId: string | null) =>
  useQuery({ queryKey: flexDutyKey(candidateId), enabled: !!candidateId, queryFn: fetchFlexDuty, refetchInterval: 60_000, refetchOnWindowFocus: true, retry: 1 });

/** Hours of all parts of today together. */
export function flexWorkedMs(f: FlexDuty, now: number): number {
  return f.done_ms + (f.part_start ? Math.max(0, now - ms(f.part_start)) : 0);
}
/** Overtime the person has confirmed, up to now. */
export function flexOvertimeMs(f: FlexDuty, now: number): number {
  if (!f.ot_from) return 0;
  return f.parts.reduce((sum, p) => sum + Math.max(0, (p.end ? ms(p.end) : now) - Math.max(ms(p.start), ms(f.ot_from))), 0);
}
const ASK_EVERY_MS = 15 * 60_000;
/** The open question, or null. A new id every 15 minutes, so the phone rings again (4 times in all). */
export function flexAsk(f: FlexDuty | null | undefined, now: number): { id: string; kind: "regular" | "overtime" } | null {
  if (!f?.tracked || !f.on_duty || !f.ask_due_at) return null;
  const since = now - ms(f.ask_due_at);
  if (since < 0) return null;
  return { id: `${f.punch_id}:${f.ask_due_at}:${Math.min(3, Math.floor(since / ASK_EVERY_MS))}`, kind: f.ot_from ? "overtime" : "regular" };
}
