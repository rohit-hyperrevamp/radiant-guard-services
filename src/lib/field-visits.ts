import { fetchAllPages } from "@/lib/supabase-batch";
import { supabase } from "@/integrations/supabase/client";
import { distanceMeters, istDateOf } from "@/lib/self-attendance";
import { indiaDate } from './work-location';

export type FieldVisit = {
  id: string;
  candidate_id: string;
  unit_id: string;
  visit_date: string;
  visit_seq: number;
  check_in_at: string;
  check_in_lat: number | null;
  check_in_lng: number | null;
  check_in_accuracy: number | null;
  check_out_at: string | null;
  check_out_lat: number | null;
  check_out_lng: number | null;
  visit_notes: string | null;
  customer_rating: number | null;
  client_signature_url: string | null;
  client_photo_url: string | null;
  client_name: string | null;
  distance_from_prev_m: number | null;
  /** Radar visit flow (20261212230000): why the officer went, how it ended, what happens next. */
  purpose?: VisitPurpose | null;
  outcome?: VisitOutcome | null;
  next_step?: string | null;
  /** On hold for a more urgent visit / left before finishing (20261231240000). */
  hold_at?: string | null;
  visit_reason?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  created_at: string;
  updated_at: string;
};

export type VisitPurpose = "site_visit" | "client_meeting" | "other";
export type VisitOutcome = "positive" | "neutral" | "follow_up" | "issue";

export const VISIT_PURPOSES: { value: VisitPurpose; label: string; hint: string }[] = [
  { value: "site_visit", label: "Site visit", hint: "Routine check: photo and feedback" },
  { value: "client_meeting", label: "Client meeting", hint: "Photo, rating, feedback, name and signature" },
];

/** Why a site visit is made: one of these, plus free words (owner 31-Dec). */
export const VISIT_REASONS = ["Regular check", "Met the guards", "Met the client", "Other work"] as const;
export function visitReasonText(choice: string | null, words: string): string | null {
  const w = words.trim();
  if (choice === "Other work" && !w) return null; // say which work
  return choice ? (w ? `${choice}: ${w}` : choice) : w || null;
}

export const VISIT_OUTCOMES: { value: VisitOutcome; label: string }[] = [
  { value: "positive", label: "Went well" },
  { value: "neutral", label: "Okay" },
  { value: "follow_up", label: "Needs follow-up" },
  { value: "issue", label: "Problem raised" },
];

export function visitPurposeLabel(p: string | null | undefined): string | null {
  return p === "other" ? "Other" : VISIT_PURPOSES.find((x) => x.value === p)?.label ?? null; // "other" = older visits
}
export function visitOutcomeLabel(o: string | null | undefined): string | null {
  return VISIT_OUTCOMES.find((x) => x.value === o)?.label ?? null;
}

/** The database does not have the new Radar columns / table / RPC yet (migration not applied). */
export function isMissingSchemaError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  if (["42703", "PGRST204", "42P01", "PGRST205", "PGRST202", "42883"].includes(e.code ?? "")) return true;
  return /does not exist|could not find the/i.test(e.message ?? "");
}

export type FieldTrackPoint = {
  id: string;
  candidate_id: string;
  track_date: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  recorded_at: string;
  visit_id: string | null;
};

function today(): string {
  return indiaDate();
}

function firstOfMonth(): string {
  return `${indiaDate().slice(0,7)}-01`;
}

// ----------------- Date range presets -----------------
export type RangePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "last_month"
  | "last_quarter"
  | "custom";

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "this_week", label: "This week" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "last_quarter", label: "Last quarter" },
  { value: "custom", label: "Custom range" },
];

export function resolveRange(
  preset: RangePreset,
  customStart?: string | null,
  customEnd?: string | null,
): { start: string; end: string; label: string; preset: RangePreset } {
  const now = new Date(`${indiaDate()}T12:00:00`);
  const p = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const td = iso(now);
  switch (preset) {
    case "today":
      return { start: td, end: td, label: "Today", preset };
    case "yesterday": {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      return { start: iso(y), end: iso(y), label: "Yesterday", preset };
    }
    case "this_week": {
      const d = new Date(now);
      const dow = (d.getDay() + 6) % 7;
      d.setDate(d.getDate() - dow);
      return { start: iso(d), end: td, label: "This week", preset };
    }
    case "this_month": {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start: iso(s), end: td, label: "This month", preset };
    }
    case "last_month": {
      const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const e = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: iso(s), end: iso(e), label: "Last month", preset };
    }
    case "last_quarter": {
      const q = Math.floor(now.getMonth() / 3);
      const startMonth = q === 0 ? 9 : (q - 1) * 3;
      const year = q === 0 ? now.getFullYear() - 1 : now.getFullYear();
      const s = new Date(year, startMonth, 1);
      const e = new Date(year, startMonth + 3, 0);
      return { start: iso(s), end: iso(e), label: "Last quarter", preset };
    }
    case "custom":
      return {
        start: customStart || td,
        end: customEnd || td,
        label: "Custom range",
        preset,
      };
  }
}

export async function fetchVisitsInRange(
  candidateId: string,
  start: string,
  end: string,
): Promise<FieldVisit[]> {
  const { data, error } = await supabase
    .from("field_visits" as never)
    .select("*")
    .eq("candidate_id", candidateId)
    .gte("visit_date", start)
    .lte("visit_date", end)
    .order("visit_date", { ascending: false })
    .order("visit_seq", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as FieldVisit[];
}

/** The day's visits; on the running day also a visit from before midnight that is not finished (12 hours, as `_visit_still_on`). */
export function stillOnFilter(day: string, now = new Date()): string {
  if (day !== indiaDate(now)) return `visit_date.eq.${day}`;
  const before = new Date(`${day}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  return `visit_date.eq.${day},and(visit_date.eq.${before.toISOString().slice(0, 10)},check_out_at.is.null,check_in_at.gt.${new Date(now.getTime() - 12 * 3_600_000).toISOString()})`;
}

export async function fetchTodayVisits(
  candidateId: string,
  date?: string,
): Promise<FieldVisit[]> {
  const { data, error } = await supabase
    .from("field_visits" as never)
    .select("*")
    .eq("candidate_id", candidateId)
    .or(stillOnFilter(date ?? today()))
    .order("visit_date", { ascending: true })
    .order("visit_seq", { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as FieldVisit[];
}

export async function fetchMonthVisitCounts(
  candidateId: string,
): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from("field_visits" as never)
    .select("unit_id")
    .eq("candidate_id", candidateId)
    .gte("visit_date", firstOfMonth())
    .not("check_out_at", "is", null)
    .is("cancelled_at", null); // left early: not a visit made
  if (error) throw error;
  const map = new Map<string, number>();
  for (const r of (data ?? []) as unknown as Array<{ unit_id: string }>) {
    map.set(r.unit_id, (map.get(r.unit_id) ?? 0) + 1);
  }
  return map;
}

export async function fetchLastVisitPerUnit(
  candidateId: string,
): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from("field_visits" as never)
    .select("unit_id, check_out_at, check_in_at")
    .eq("candidate_id", candidateId)
    .not("check_out_at", "is", null)
    .is("cancelled_at", null)
    .order("check_out_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const map = new Map<string, string>();
  for (const r of (data ?? []) as unknown as Array<{
    unit_id: string;
    check_out_at: string;
  }>) {
    if (!map.has(r.unit_id)) map.set(r.unit_id, r.check_out_at);
  }
  return map;
}

export async function fetchTodayTrackPoints(
  candidateId: string,
  date?: string,
): Promise<FieldTrackPoint[]> {
  // A long day has more than 1,000 points: one request would leave out the end of the day.
  return fetchAllPages<FieldTrackPoint>((from, to) => supabase
    .from("field_track_points" as never)
    .select("*")
    .eq("candidate_id", candidateId)
    .eq("track_date", date ?? today())
    .order("recorded_at", { ascending: true }).order("id").range(from, to));
}

export async function insertTrackPoint(params: {
  candidateId: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  visitId: string | null;
}): Promise<void> {
  const { error } = await supabase.from("field_track_points" as never).insert({
    candidate_id: params.candidateId,
    track_date: today(),
    lat: params.lat,
    lng: params.lng,
    accuracy: params.accuracy,
    visit_id: params.visitId,
  } as never);
  if (error) throw error;
}

/** Points kept on the phone, with the time they were read. */
export async function sendTrackPoints(candidateId: string, points: { lat: number; lng: number; accuracy: number; at: string }[]): Promise<void> {
  const { error } = await supabase.from("field_track_points" as never).insert(
    points.map((p) => ({ candidate_id: candidateId, track_date: istDateOf(new Date(p.at)), lat: p.lat, lng: p.lng, accuracy: p.accuracy, recorded_at: p.at, visit_id: null })) as never,
  );
  if (error) throw error;
}

/** Create a new visit row (check-in). Returns the created id. */
export async function createVisit(params: {
  candidateId: string;
  unitId: string;
  lat: number;
  lng: number;
  accuracy: number;
  visitSeq: number;
  prevLat: number | null;
  prevLng: number | null;
  purpose?: VisitPurpose | null;
}): Promise<FieldVisit> {
  const distFromPrev =
    params.prevLat != null && params.prevLng != null
      ? distanceMeters({ lat: params.prevLat, lng: params.prevLng }, { lat: params.lat, lng: params.lng })
      : null;
  const row: Record<string, unknown> = {
    candidate_id: params.candidateId,
    unit_id: params.unitId,
    visit_date: today(),
    visit_seq: params.visitSeq,
    check_in_at: new Date().toISOString(),
    check_in_lat: params.lat,
    check_in_lng: params.lng,
    check_in_accuracy: params.accuracy,
    distance_from_prev_m: distFromPrev,
  };
  if (params.purpose) row.purpose = params.purpose;
  let res = await supabase.from("field_visits" as never).insert(row as never).select("*").single();
  if (res.error && params.purpose && isMissingSchemaError(res.error)) {
    // Purpose column not deployed yet — the visit itself must still be recorded.
    delete row.purpose;
    res = await supabase.from("field_visits" as never).insert(row as never).select("*").single();
  }
  if (res.error) throw res.error;
  return res.data as unknown as FieldVisit;
}

/** Complete a visit (check-out) with the officer's feedback. The database checks the photo, rating and position. */
export async function completeVisit(params: {
  id: string;
  lat: number;
  lng: number;
  accuracy: number;
  place?: string | null;
  visitNotes: string;
  customerRating: number | null;
  clientSignatureUrl?: string | null;
  clientPhotoUrl?: string | null;
  clientName?: string | null;
  outcome?: VisitOutcome | null;
  nextStep?: string | null;
  reason?: string | null;
}): Promise<FieldVisit> {
  const base: Record<string, unknown> = {
    check_out_at: new Date().toISOString(),
    check_out_lat: params.lat,
    check_out_lng: params.lng,
    check_out_accuracy: params.accuracy,
    check_out_place: params.place ?? null,
    visit_notes: params.visitNotes,
    customer_rating: params.customerRating,
    client_signature_url: params.clientSignatureUrl ?? null,
    client_photo_url: params.clientPhotoUrl ?? null,
    client_name: params.clientName ?? null,
  };
  const extra = { outcome: params.outcome ?? null, next_step: params.nextStep?.trim() || null, ...(params.reason ? { visit_reason: params.reason } : {}) };
  let res = await supabase.from("field_visits" as never).update({ ...base, ...extra } as never).eq("id", params.id).select("*").single();
  if (res.error && isMissingSchemaError(res.error)) {
    // Outcome / next-step columns not deployed yet: keep them in the saved notes so nothing is lost.
    const folded = [
      params.visitNotes,
      extra.outcome ? `Outcome: ${visitOutcomeLabel(extra.outcome)}` : null,
      extra.next_step ? `Next step: ${extra.next_step}` : null,
    ].filter(Boolean).join("\n");
    res = await supabase.from("field_visits" as never).update({ ...base, visit_notes: folded } as never).eq("id", params.id).select("*").single();
  }
  if (res.error) throw res.error;
  // A visit already closed or cancelled elsewhere keeps its old record without an error.
  const saved = res.data as unknown as FieldVisit & { cancelled_at?: string | null };
  if (saved.cancelled_at) throw new Error("This visit was already cancelled, so nothing was saved. Refresh the page.");
  if (Date.parse(String(saved.check_out_at)) !== Date.parse(String(base.check_out_at))) throw new Error("This visit was already finished on another phone or page. Refresh to see it.");
  return saved;
}

// ----------------- "I want to meet" visit plans -----------------
export type VisitPlanStatus = "planned" | "on_hold" | "checked_in" | "cancelled";
export type VisitPlan = {
  id: string;
  candidate_id: string;
  unit_id: string;
  plan_date: string;
  purpose: VisitPurpose;
  note: string | null;
  status: VisitPlanStatus;
  start_lat: number | null;
  start_lng: number | null;
  visit_id: string | null;
  /** Set when a manager asked for this visit. */
  request_id?: string | null;
  created_at: string;
  /** Kept on this device only because the plans table is not deployed yet. */
  local?: boolean;
};

const localPlanKey = (candidateId: string) => `radiant:radar-plan:${candidateId}`;

function readLocalPlan(candidateId: string, date: string): VisitPlan | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(localPlanKey(candidateId));
    const plan = raw ? (JSON.parse(raw) as VisitPlan) : null;
    return plan && plan.plan_date === date && plan.status === "planned" ? plan : null;
  } catch {
    return null;
  }
}

export function clearLocalPlan(candidateId: string) {
  if (typeof window === "undefined") return;
  try { window.localStorage.removeItem(localPlanKey(candidateId)); } catch { /* best effort */ }
}

/** The officer's open plan for the day (planned, not yet checked in), or null. */
export async function fetchActivePlan(candidateId: string, date = today()): Promise<VisitPlan | null> {
  const { data, error } = await supabase
    .from("field_visit_plans" as never)
    .select("*")
    .eq("candidate_id", candidateId)
    .eq("plan_date", date)
    .eq("status", "planned")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return readLocalPlan(candidateId, date);
    throw error;
  }
  return (data as unknown as VisitPlan | null) ?? readLocalPlan(candidateId, date);
}

/**
 * Plans on a date (Radar overview / officer day) — for the given officers, or every plan row
 * security lets the reader see when `candidateIds` is null. Empty if the table is not deployed.
 */
export async function fetchPlansForDate(candidateIds: string[] | null, date: string): Promise<VisitPlan[]> {
  if (candidateIds && !candidateIds.length) return [];
  let q = supabase.from("field_visit_plans" as never).select("*").eq("plan_date", date);
  if (candidateIds) q = q.in("candidate_id", candidateIds);
  const { data, error } = await q.order("created_at", { ascending: true });
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return (data ?? []) as unknown as VisitPlan[];
}

/** "I want to meet": save where the officer is heading and why (one open plan at a time). */
export async function planVisit(params: {
  candidateId: string;
  unitId: string;
  purpose: VisitPurpose;
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
}): Promise<VisitPlan> {
  const { data, error } = await supabase.rpc("radar_plan_visit" as never, {
    _unit_id: params.unitId,
    _purpose: params.purpose,
    _note: params.note?.trim() || null,
    _lat: params.lat ?? null,
    _lng: params.lng ?? null,
  } as never);
  if (!error) {
    clearLocalPlan(params.candidateId);
    return data as unknown as VisitPlan;
  }
  if (!isMissingSchemaError(error)) throw error;
  const plan: VisitPlan = {
    id: `local-${Date.now()}`,
    candidate_id: params.candidateId,
    unit_id: params.unitId,
    plan_date: today(),
    purpose: params.purpose,
    note: params.note?.trim() || null,
    status: "planned",
    start_lat: params.lat ?? null,
    start_lng: params.lng ?? null,
    visit_id: null,
    created_at: new Date().toISOString(),
    local: true,
  };
  try { window.localStorage.setItem(localPlanKey(params.candidateId), JSON.stringify(plan)); } catch { /* best effort */ }
  return plan;
}

export async function cancelPlan(plan: VisitPlan): Promise<void> {
  if (plan.local) {
    clearLocalPlan(plan.candidate_id);
    return;
  }
  const { error } = await supabase.rpc("radar_cancel_plan" as never, { _plan_id: plan.id } as never);
  if (error) throw error;
}

/** Google Maps turn-by-turn directions to a site (opens the native maps app on phones). */
export function directionsUrl(to: { lat: number; lng: number }, from?: { lat: number; lng: number } | null): string {
  const origin = from ? `&origin=${from.lat},${from.lng}` : "";
  return `https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}${origin}&travelmode=driving`;
}

/** Upload a data URL (PNG/JPEG) to field-visit-proofs bucket. Returns storage path. */
export async function uploadVisitProof(params: {
  candidateId: string;
  visitId: string;
  kind: "signature" | "client";
  dataUrl: string;
}): Promise<string> {
  const ext = params.kind === "signature" ? "png" : "jpg";
  const contentType = params.kind === "signature" ? "image/png" : "image/jpeg";
  const path = `${params.candidateId}/${params.visitId}/${params.kind}-${crypto.randomUUID()}.${ext}`;
  // Convert data URL to Blob
  const res = await fetch(params.dataUrl);
  const blob = await res.blob();
  const { error } = await supabase.storage
    .from("field-visit-proofs")
    .upload(path, blob, { contentType, upsert: false });
  if (error) throw error;
  return path;
}

/** Get a signed URL for a storage path (600s). */
export async function signedProofUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from("field-visit-proofs")
    .createSignedUrl(path, 600);
  if (error) return null;
  return data?.signedUrl ?? null;
}

/** Given the FO's current position and a list of units with lat/lng, return the nearest within maxMeters. */
export function findNearestUnit<T extends { latitude: number | null; longitude: number | null; unit_id: string }>(
  units: T[],
  pos: { lat: number; lng: number },
  maxMeters = 500,
): { unit: T; distance: number } | null {
  let best: { unit: T; distance: number } | null = null;
  for (const u of units) {
    if (u.latitude == null || u.longitude == null) continue;
    const d = distanceMeters(pos, { lat: Number(u.latitude), lng: Number(u.longitude) });
    if (d == null) continue;
    if (!best || d < best.distance) best = { unit: u, distance: d };
  }
  if (!best) return null;
  if (best.distance > maxMeters) return best; // caller decides
  return best;
}
