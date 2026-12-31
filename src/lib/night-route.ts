import { supabase } from "@/integrations/supabase/client";
import { distanceMeters } from "@/lib/self-attendance";

/** Night route (owner 31-Dec, `20261231244000_night_route.sql`): all rules live in the database functions. */
export type NightProof = { id: string; place_id: string | null; place_name: string | null; photo_path: string; feedback: string; lat: number; lng: number; distance_m: number | null; done_at: string };
export type NightPlace = { id: string; name: string; lat: number | null; lng: number | null; radius_m: number };
export type NightStop = {
  id: string; unit_id: string; position: number; status: "pending" | "done" | "missed"; why: string | null; urgent: boolean; urgent_reason: string | null; mine: boolean | null; done_at: string | null;
  site: string; code: string | null; address: string | null; lat: number | null; lng: number | null; radius_m: number; places: NightPlace[]; proofs: NightProof[];
};
export type NightRoute = {
  id: string; branch_id: string; route_date: string; candidate_id: string; source_id: string | null; officer: string; code: string | null; mobile: string | null; source: string | null;
  status: "draft" | "approved" | "sent" | "accepted" | "declined" | "closed"; starts_at: string; ends_at: string; tell_at: string; answered_at: string | null;
  decline_reason: string | null; unfinished_reason: string | null; reason_needed: boolean; last_lat: number | null; last_lng: number | null; last_seen_at: string | null; trail: [number, number][]; stops: NightStop[];
};
export type NightSettings = { branch_id: string; branch: string; enabled: boolean; stops_per_officer: number; make_at: string; tell_at: string; start_at: string; end_at: string };
export type NightBoard = { settings: NightSettings[]; officers: { id: string; name: string; branch_id: string }[]; routes: NightRoute[] };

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
export const makeNightRoutes = (branch: string, date: string, again: boolean) => call<number>("night_routes_make", { _branch: branch, _date: date, _again: again });
export const saveNightSettings = (branch: string, enabled: boolean, stops: number) => call<void>("night_route_settings_save", { _branch: branch, _enabled: enabled, _stops: stops });
export const changeNightRoute = (route: string, c: { candidate?: string; source?: string; units?: string[] }) =>
  call<NightRoute>("night_route_change", { _route: route, _candidate: c.candidate ?? null, _source: c.source ?? null, _units: c.units ?? null });
export const approveNightRoutes = (routes: string[]) => call<number>("night_routes_approve", { _routes: routes });
export const answerNightRoute = (route: string, accept: boolean, reason?: string) => call<void>("night_route_answer", { _route: route, _accept: accept, _reason: reason ?? null });
export const addUrgentSite = (route: string, unit: string, reason: string) => call<void>("night_route_urgent", { _route: route, _unit: unit, _reason: reason });
export const finishNightRoute = (route: string, reason?: string) => call<void>("night_route_finish", { _route: route, _reason: reason ?? null });
export const pingNightRoute = (route: string, p: { lat: number; lng: number; accuracy?: number | null }) =>
  call<void>("night_route_ping", { _route: route, _lat: p.lat, _lng: p.lng, _accuracy: p.accuracy ?? null });
export const sendNightProof = (a: { stop: string; place: string | null; photo: string; feedback: string; lat: number; lng: number; accuracy: number | null }) =>
  call<{ left: number; done: boolean }>("night_stop_proof", { _stop: a.stop, _place: a.place, _photo: a.photo, _feedback: a.feedback, _lat: a.lat, _lng: a.lng, _accuracy: a.accuracy });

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
  return d <= place.radius_m + Math.min(Math.max(pos.accuracy ?? 0, 0), 150) ? 0 : d;
}
/** Move one item up or down in the list. */
export function moveItem<T>(list: T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
export const nightProgress = (r: Pick<NightRoute, "stops">) => ({ done: r.stops.filter((s) => s.status === "done").length, all: r.stops.length });
