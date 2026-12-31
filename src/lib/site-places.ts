import { supabase } from "@/integrations/supabase/client";
import { distanceMeters } from "@/lib/self-attendance";

/**
 * Several places on one client site ("Gate 1", "Gate 2"; owner 31-Dec, `unit_places`). A site without places keeps its
 * one pin. The database measures the same way (`_site_point`): the place where the person is best inside the circle.
 */
export type SitePlace = { id: string; unit_id: string; name: string; latitude: number; longitude: number; radius_m: number | null; position: number };
export type VisitPoint = { visit_id: string; place_id: string; photo_path: string; review: string; distance_m: number | null; done_at: string };
type Pos = { lat: number; lng: number };

/** The place to measure from. `fallbackRadius` = the site's own or the role's distance. */
export function bestPlace<T extends { latitude: number; longitude: number; radius_m?: number | null; radiusM?: number }>(
  places: readonly T[] | null | undefined, pos: Pos | null, fallbackRadius: number,
): { place: T; distance: number | null; radius: number } | null {
  if (!places?.length) return null;
  const all = places.map((place) => ({
    place,
    distance: pos ? distanceMeters(pos, { lat: Number(place.latitude), lng: Number(place.longitude) }) : null,
    radius: place.radius_m ?? place.radiusM ?? fallbackRadius,
  }));
  if (!pos) return all[0] ?? null;
  return all.sort((a, b) => (a.distance ?? Infinity) - a.radius - ((b.distance ?? Infinity) - b.radius))[0] ?? null;
}

/** Start / end of duty: the site as seen from where the person stands. */
export function siteFrom<U extends { name: string; latitude: number | null; longitude: number | null; radiusM?: number; places?: { name: string; latitude: number; longitude: number; radiusM: number }[] }>(unit: U, pos: Pos): U {
  const best = bestPlace(unit.places, pos, unit.radiusM ?? 300);
  return best ? { ...unit, name: `${unit.name} - ${best.place.name}`, latitude: best.place.latitude, longitude: best.place.longitude, radiusM: best.radius } : unit;
}

export async function fetchPlaces(unitIds: string[]): Promise<Map<string, SitePlace[]>> {
  const out = new Map<string, SitePlace[]>();
  const chunks = Array.from({ length: Math.ceil(unitIds.length / 150) }, (_, i) => unitIds.slice(i * 150, i * 150 + 150));
  const res = await Promise.all(chunks.map((c) => supabase.from("unit_places" as never).select("id, unit_id, name, latitude, longitude, radius_m, position").eq("active", true).in("unit_id", c).order("position")));
  for (const r of res) {
    if (r.error) throw r.error;
    for (const p of (r.data ?? []) as unknown as SitePlace[]) out.set(p.unit_id, [...(out.get(p.unit_id) ?? []), p]);
  }
  return out;
}

export async function fetchVisitPoints(visitId: string): Promise<VisitPoint[]> {
  const { data, error } = await supabase.from("field_visit_points" as never).select("visit_id, place_id, photo_path, review, distance_m, done_at").eq("visit_id", visitId);
  if (error) throw error;
  return (data ?? []) as unknown as VisitPoint[];
}

const call = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as T;
};
export const savePointDone = (a: { visitId: string; placeId: string; photo: string; review: string; lat: number; lng: number; accuracy: number }) =>
  call<{ done: number; total: number }>("visit_point_done", { _visit: a.visitId, _place: a.placeId, _photo: a.photo, _review: a.review, _lat: a.lat, _lng: a.lng, _accuracy: a.accuracy });
export const savePlace = (a: { unitId: string; id: string | null; name: string; lat: number; lng: number; radius: number | null }) =>
  call<string>("unit_place_save", { _unit: a.unitId, _id: a.id, _name: a.name, _lat: a.lat, _lng: a.lng, _radius: a.radius });
export const removePlace = (id: string) => call<void>("unit_place_remove", { _id: id });
export type PlacePerson = { candidate_id: string; name: string; code: string | null; role: string | null; place_id: string | null };
export const fetchPlacePeople = (unitId: string) => call<PlacePerson[]>("site_people_places", { _unit: unitId });
export const setPersonPlace = (candidateId: string, unitId: string, placeId: string | null) =>
  call<void>("person_place_set", { _candidate: candidateId, _unit: unitId, _place: placeId });
export const setDutyPlace = (dutyId: string, placeId: string) => call<void>("duty_assignment_set_place", { _id: dutyId, _place: placeId });
export const canManagePlaces = (unitId: string) => call<boolean>("can_manage_unit_places", { _unit: unitId });
