import { supabase } from "@/integrations/supabase/client";
import { distanceMeters } from "@/lib/self-attendance";
import { placeMargin } from "@/lib/attendance-position";

/** Night route (owner 31-Dec; made by the control room from saved routes since 1-Jan-2027, `20270101097000_night_saved_routes.sql`): all rules live in the database functions. */
export type NightProof = { id: string; place_id: string | null; place_name: string | null; photo_path: string; feedback: string; lat: number; lng: number; distance_m: number | null; done_at: string };
export type NightPlace = { id: string; name: string; lat: number | null; lng: number | null; radius_m: number };
export type NightStop = {
  id: string; unit_id: string; position: number; status: "pending" | "done" | "missed"; why: string | null; urgent: boolean; urgent_reason: string | null; mine: boolean | null; request_id?: string | null; carried_from?: string | null; done_at: string | null;
  site: string; code: string | null; address: string | null; lat: number | null; lng: number | null; radius_m: number; places: NightPlace[]; proofs: NightProof[];
};
export type NightRoute = {
  id: string; branch_id: string; route_date: string; candidate_id: string; source_id: string | null; officer: string; code: string | null; mobile: string | null; source: string | null; saved_id?: string | null; route_name?: string | null;
  status: "draft" | "approved" | "sent" | "accepted" | "declined" | "closed"; starts_at: string; ends_at: string; tell_at: string; answered_at: string | null;
  decline_reason: string | null; unfinished_reason: string | null; reason_needed: boolean; last_lat: number | null; last_lng: number | null; last_seen_at: string | null; trail: [number, number][]; stops: NightStop[];
};
export type NightSettings = { branch_id: string; branch: string; enabled: boolean; stops_per_officer: number; nights_per_week: number; approve_first: boolean; make_at: string; tell_at: string; start_at: string; end_at: string };
export type NightBoard = { can_edit: boolean; settings: NightSettings[]; officers: { id: string; name: string; branch_id: string }[]; saved: { id: string; name: string; branch_id: string }[]; routes: NightRoute[] };
/** A route the control room keeps: a name and client sites in order. */
export type NightSavedRoute = { id: string; name: string; branch_id: string; sites: { id: string; site: string; code: string | null; active: boolean; pin: boolean }[]; last: { date: string; officer: string; done: number; all: number } | null };
export type NightPlanNight = { id: string; date: string; branch_id: string; candidate_id: string; officer: string; saved_id: string | null; route: string | null; status: NightRoute["status"]; auto: boolean; sites: number; left_over: number };
export type NightPlan = {
  can_edit: boolean; tonight: string; settings: NightSettings[]; officers: { id: string; name: string; code: string | null; branch_id: string }[];
  saved: NightSavedRoute[]; loose: { id: string; site: string; code: string | null; address: string | null; branch_id: string }[]; nights: NightPlanNight[];
};

export const NIGHT_BOARD = "night-board";
export const MY_NIGHT = ["my-night-route"] as const;
export const DECLINE_REASONS = ["My health is not okay", "Family emergency", "No vehicle", "Already on other work"];
export const UNFINISHED_REASONS = ["Not enough time", "Heavy rain or bad road", "Vehicle problem", "Health problem", "Site was closed", "Urgent work came up"];
export const FEEDBACK_CHOICES = ["All fine", "Guard was sleeping", "Guard not at the post", "Guard not in uniform", "Lights or gate problem", "Client has a complaint"];
export const URGENT_REASONS = ["Guard is not answering", "Client called", "Guard absent", "Security problem"];

export const NIGHT_STATUS: Record<NightRoute["status"], { label: string; cls: string }> = {
  draft: { label: "To approve", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  approved: { label: "Approved", cls: "bg-accent/15 text-accent" },
  sent: { label: "Waiting for answer", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  accepted: { label: "Accepted", cls: "bg-success/15 text-success" },
  declined: { label: "Declined", cls: "bg-destructive/15 text-destructive" },
  closed: { label: "Finished", cls: "bg-secondary text-muted-foreground" },
};

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as unknown as T;
}
export const fetchNightBoard = (date: string) => call<NightBoard>("night_routes_board", { _date: date });
export const fetchMyNightRoute = () => call<NightRoute | null>("my_night_route");
export const fetchNightHistory = (candidateId: string | null) => call<NightRoute[]>("night_route_history", { _candidate: candidateId, _limit: 30 });
export const fetchNightPlan = () => call<NightPlan>("night_plan_board");
export const saveNightSavedRoute = (a: { id: string | null; branch: string; name: string; units: string[] | null; active: boolean }) =>
  call<string>("night_saved_route_save", { _id: a.id, _branch: a.branch, _name: a.name, _units: a.units, _active: a.active });
export const assignNightRoute = (saved: string, candidate: string, dates: string[]) => call<number>("night_route_assign", { _saved: saved, _candidate: candidate, _dates: dates });
export const removeNightRoute = (route: string) => call<void>("night_route_remove", { _route: route });
export const shuffleNightWeeks = (branch: string) => call<number>("night_weeks_shuffle", { _branch: branch });
export const saveNightSettings = (branch: string, s: { on: boolean; stops: number; nights: number; approve: boolean }) =>
  call<void>("night_route_settings_save", { _branch: branch, _enabled: s.on, _stops: s.stops, _nights: s.nights, _approve: s.approve });
export const changeNightRoute = (route: string, c: { candidate?: string; saved?: string; units?: string[]; /** The pending sites on screen: a site added meanwhile is never dropped. */ seen?: string[] }) =>
  call<NightRoute>("night_route_change", { _route: route, _candidate: c.candidate ?? null, _saved: c.saved ?? null, _units: c.units ?? null, _seen: c.seen ?? null });
export const approveNightRoutes = (routes: string[]) => call<number>("night_routes_approve", { _routes: routes });
export const answerNightRoute = (route: string, accept: boolean, reason?: string) => call<void>("night_route_answer", { _route: route, _accept: accept, _reason: reason ?? null });
export const addUrgentSite = (route: string, unit: string, reason: string) => call<void>("night_route_urgent", { _route: route, _unit: unit, _reason: reason });
export const finishNightRoute = (route: string, reason?: string) => call<void>("night_route_finish", { _route: route, _reason: reason ?? null });
export const pingNightRoute = (route: string, p: { lat: number; lng: number; accuracy?: number | null }) =>
  call<void>("night_route_ping", { _route: route, _lat: p.lat, _lng: p.lng, _accuracy: p.accuracy ?? null });
export const sendNightProof = (a: { stop: string; place: string | null; photo: string; feedback: string; lat: number; lng: number; accuracy: number | null; sign?: string | null; met?: string }) =>
  call<{ left: number; done: boolean }>("night_stop_proof", { _stop: a.stop, _place: a.place, _photo: a.photo, _feedback: a.feedback, _lat: a.lat, _lng: a.lng, _accuracy: a.accuracy, _sign: a.sign ?? null, _met: a.met?.trim() || null });

/** The places still to check at a stop; a site without named places is one place. */
export function placesLeft(s: Pick<NightStop, "places" | "proofs" | "lat" | "lng" | "radius_m" | "site">): (Omit<NightPlace, "id"> & { id: string | null })[] {
  if (!s.places.length) return s.proofs.length ? [] : [{ id: null, name: s.site, lat: s.lat, lng: s.lng, radius_m: s.radius_m }];
  const done = new Set(s.proofs.map((p) => p.place_id));
  return s.places.filter((p) => !done.has(p.id));
}
/** Metres to go before the place opens; 0 = there; null = not known yet. Same allowance as the database. */
export function metresAway(place: { lat: number | null; lng: number | null; radius_m: number }, pos: { lat: number; lng: number; accuracy?: number | null } | null): number | null {
  if (!pos) return null;
  if (place.lat == null || place.lng == null) return 0; // the first check saves the place
  const d = distanceMeters(pos, { lat: Number(place.lat), lng: Number(place.lng) });
  if (d == null) return null;
  return d <= place.radius_m + placeMargin(pos.accuracy) ? 0 : d;
}
/** Move one item up or down in the list. */
export function moveItem<T>(list: T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
/** The next nights from a date, "2027-01-02" style. */
export const nightsFrom = (from: string, n: number) => Array.from({ length: n }, (_, i) => { const x = new Date(`${from}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
export const nightProgress = (r: Pick<NightRoute, "stops">) => ({ done: r.stops.filter((s) => s.status === "done").length, all: r.stops.length });
