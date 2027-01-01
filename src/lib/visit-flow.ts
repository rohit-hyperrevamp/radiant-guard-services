import { supabase } from "@/integrations/supabase/client";
import { indiaDate } from "@/lib/work-location";
import { stillOnFilter, type FieldVisit, type VisitPlan } from "@/lib/field-visits";

/**
 * Client visit flow (owner 31-Dec, `20261231240000_visit_flow.sql`): one visit is live at a time, others can wait
 * "on hold". Every change goes through the database functions, which also tell the managers.
 */
export type HeldVisit = { kind: "plan" | "visit"; id: string; unit_id: string; note: string | null };
export type VisitAnswer = { plan_id: string | null; waiting: boolean; held: { kind: "plan" | "visit"; id: string; site: string } | null; night?: string };

/** The visit the officer is on now: checked in, not finished and not on hold. */
export const isOpenVisit = (v: Pick<FieldVisit, "check_out_at" | "hold_at">) => !v.check_out_at && !v.hold_at;
/** Really completed, not left early. */
export const isCompletedVisit = (v: Pick<FieldVisit, "check_out_at" | "cancelled_at">) => !!v.check_out_at && !v.cancelled_at;

/** Turn-by-turn to the site from where the phone is; a site without a saved location is found by its address. */
export function navigationUrl(site: { latitude: number | null; longitude: number | null; unit_name: string; address: string | null }): string {
  const to = site.latitude != null && site.longitude != null
    ? `${Number(site.latitude)},${Number(site.longitude)}`
    : encodeURIComponent([site.unit_name, site.address].filter(Boolean).join(", "));
  return `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=driving&dir_action=navigate`;
}

export async function answerVisitRequest(id: string, accept: boolean, reason?: string, pos?: { lat: number; lng: number } | null): Promise<VisitAnswer> {
  const { data, error } = await supabase.rpc("visit_request_answer" as never, {
    _id: id, _accept: accept, _reason: reason ?? null, _lat: pos?.lat ?? null, _lng: pos?.lng ?? null,
  } as never);
  if (error) throw error;
  return data as unknown as VisitAnswer;
}

export async function changeVisit(kind: "plan" | "visit", id: string, action: "resume" | "cancel", reason?: string): Promise<void> {
  const { error } = await supabase.rpc("visit_change" as never, { _kind: kind, _id: id, _action: action, _reason: reason ?? null } as never);
  if (error) throw error;
}

export async function fetchHeldVisits(candidateId: string): Promise<HeldVisit[]> {
  const day = indiaDate();
  const [plans, visits] = await Promise.all([
    supabase.from("field_visit_plans" as never).select("*").eq("candidate_id", candidateId).eq("plan_date", day).eq("status", "on_hold").order("created_at"),
    supabase.from("field_visits" as never).select("*").eq("candidate_id", candidateId).or(stillOnFilter(day)).is("check_out_at", null).not("hold_at" as never, "is", null).order("check_in_at"),
  ]);
  if (plans.error) throw plans.error;
  if (visits.error) throw visits.error;
  return [
    ...((visits.data ?? []) as unknown as FieldVisit[]).map((v) => ({ kind: "visit" as const, id: v.id, unit_id: v.unit_id, note: null })),
    ...((plans.data ?? []) as unknown as VisitPlan[]).map((p) => ({ kind: "plan" as const, id: p.id, unit_id: p.unit_id, note: p.note })),
  ];
}
