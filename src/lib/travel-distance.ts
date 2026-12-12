// Field travel distance — the one rule for live km on the phone. The database
// recomputes the claimed km with the same constants (fo_travel_track_km in
// 20261212231000_fo_travel_tracking.sql); keep both in step.

export type TravelVehicleType = "bike" | "car" | "public_transport" | "other";

export const TRAVEL_VEHICLES: ReadonlyArray<{ value: TravelVehicleType; label: string }> = [
  { value: "bike", label: "Bike" },
  { value: "car", label: "Car" },
  { value: "public_transport", label: "Public transport" },
  { value: "other", label: "Other" },
];

export function travelVehicleLabel(v: string | null | undefined): string {
  return TRAVEL_VEHICLES.find((t) => t.value === v)?.label ?? "Other";
}

/** Fixes worse than this (metres) are ignored. */
export const MAX_ACCURACY_M = 100;
/** Faster than this between two fixes (≈200 km/h) is a GPS jump, not travel. */
export const MAX_SPEED_MPS = 55;
/** Moves shorter than this are GPS jitter while standing still. */
export const MIN_STEP_M = 25;
/** After this many jumps in a row the anchor itself was wrong: restart from the new fix. */
export const JUMP_RESET_COUNT = 3;

/** Recording throttle on the phone: a point every 30 s once moved 50 m, else at most every 60 s. */
export const RECORD_MIN_INTERVAL_MS = 30_000;
export const RECORD_MIN_MOVE_M = 50;
export const RECORD_MAX_INTERVAL_MS = 60_000;

export type TravelPoint = { lat: number; lng: number; accuracy: number | null; at: number };

export function haversineM(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const usable = (p: TravelPoint) =>
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lng) <= 180 &&
  Number.isFinite(p.at) &&
  p.accuracy != null &&
  Number.isFinite(p.accuracy) &&
  p.accuracy >= 0 &&
  p.accuracy <= MAX_ACCURACY_M;

/**
 * Kilometres travelled along the points (sorted by time inside). Drops poor
 * fixes, impossible jumps and standing-still jitter; returns km with the
 * points that made up the counted path (for drawing).
 */
export function computeTrackKm(points: TravelPoint[]): { km: number; kept: TravelPoint[] } {
  const sorted = [...points].sort((a, b) => a.at - b.at);
  let anchor: TravelPoint | null = null;
  let total = 0;
  let rejects = 0;
  const kept: TravelPoint[] = [];
  for (const p of sorted) {
    if (!usable(p)) continue;
    if (!anchor) {
      anchor = p;
      kept.push(p);
      continue;
    }
    const dt = (p.at - anchor.at) / 1000;
    if (dt <= 0) continue;
    const d = haversineM(anchor, p);
    if (d / dt > MAX_SPEED_MPS) {
      rejects += 1;
      if (rejects >= JUMP_RESET_COUNT) {
        anchor = p;
        rejects = 0;
        kept.push(p);
      }
      continue;
    }
    rejects = 0;
    if (d < MIN_STEP_M) continue;
    total += d;
    anchor = p;
    kept.push(p);
  }
  return { km: Math.round(total) / 1000, kept };
}

/** Should the phone store this fix (given the last stored one)? */
export function shouldRecordPoint(last: TravelPoint | null, next: TravelPoint): boolean {
  if (!usable(next)) return false;
  if (!last) return true;
  const elapsed = next.at - last.at;
  if (elapsed <= 0) return false;
  if (elapsed >= RECORD_MAX_INTERVAL_MS) return true;
  return elapsed >= RECORD_MIN_INTERVAL_MS && haversineM(last, next) >= RECORD_MIN_MOVE_M;
}

/**
 * Claim money: km × per-km rate per vehicle type. Any type with km but no
 * rate makes the whole amount null (km only — the transport team sets the rate).
 */
export function travelClaimAmount(
  kmByType: Partial<Record<TravelVehicleType, number>>,
  rates: Partial<Record<TravelVehicleType, number | null>>,
): number | null {
  let total = 0;
  for (const [type, km] of Object.entries(kmByType) as Array<[TravelVehicleType, number]>) {
    const k = Math.round((Number(km) || 0) * 100) / 100;
    if (k <= 0) continue;
    const rate = rates[type];
    if (rate == null || !Number.isFinite(Number(rate))) return null;
    total += Math.round(k * Number(rate) * 100) / 100;
  }
  return Math.round(total * 100) / 100;
}
