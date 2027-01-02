import { useQuery } from "@tanstack/react-query";
import { haversineM, MAX_SPEED_MPS } from "@/lib/travel-distance";

/**
 * A recorded way as clean lines on real roads (owner 2-Jan-2027). Weak and impossible readings are dropped, the rest is matched
 * to the road network; a stretch without readings is shown as the likely road (dashed), never as a straight line across the map.
 * Display only: kilometres and claims keep their own maths.
 */
export type LatLng = [number, number];
export type TrackPoint = { lat: number; lng: number; at?: string | number | null };
export type TrackLine = { coords: LatLng[]; kind: "road" | "raw" | "gap" };

/** Standing still wanders about this much. */
const STILL_M = 25;
const GAP_MS = 10 * 60_000;
const GAP_M = 1000;
/** Without times only the distance tells that the phone was silent in between. */
const GAP_M_NO_TIME = 2500;
const CHUNK = 90;
const MAX_CHUNKS = 30;

type P = { lat: number; lng: number; at: number | null };
const ms = (v: TrackPoint["at"]) => (v == null ? null : typeof v === "number" ? v : Date.parse(v));

export function cleanTrack(points: readonly TrackPoint[]): P[] {
  const all = points
    .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng), at: ms(p.at) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && (p.lat !== 0 || p.lng !== 0));
  if (all.every((p) => p.at != null)) all.sort((a, b) => a.at! - b.at!);
  const out: P[] = [];
  let jumps: P[] = [];
  for (const p of all) {
    const last = out[out.length - 1];
    if (!last) { out.push(p); continue; }
    const d = haversineM(last, p);
    if (d < STILL_M) { jumps = []; continue; }
    const s = p.at != null && last.at != null ? (p.at - last.at) / 1000 : null;
    if (s != null && d / Math.max(s, 1) > MAX_SPEED_MPS) {
      // One wrong reading is dropped; three in a row near each other mean the earlier place was the wrong one.
      jumps.push(p);
      if (jumps.length >= 3) { if (out.length === 1) out.pop(); out.push(p); jumps = []; }
      continue;
    }
    jumps = [];
    out.push(p);
  }
  return out;
}

/** Stretches with readings; between two of them the phone was silent. */
export function splitTrack(points: P[]): P[][] {
  const out: P[][] = [];
  for (const p of points) {
    const cur = out[out.length - 1];
    const last = cur?.[cur.length - 1];
    const d = last ? haversineM(last, p) : 0;
    const silent = last && (last.at != null && p.at != null ? p.at - last.at > GAP_MS && d > GAP_M : d > GAP_M_NO_TIME);
    if (!cur || silent) out.push([p]);
    else cur.push(p);
  }
  return out;
}

const pathM = (c: readonly { lat: number; lng: number }[]) => c.reduce((m, p, i) => (i ? m + haversineM(c[i - 1]!, p) : 0), 0);
const coords = (c: readonly P[]): LatLng[] => c.map((p) => [p.lat, p.lng]);
/** A road way is believed only if it is about as long as what was recorded. */
export const believable = (roadM: number, recordedM: number) => roadM <= recordedM * 1.6 + 300;

const OSRM = "https://router.project-osrm.org";
const cache = new Map<string, unknown>();
/** The road service did not answer: nobody asks again for a minute, so the map goes on with plain lines at once. */
let quietUntil = 0;
async function ask(url: string, signal?: AbortSignal): Promise<any> {
  if (cache.has(url)) return cache.get(url);
  if (Date.now() < quietUntil || signal?.aborted) throw new Error("road service");
  let j: unknown;
  try {
    const late = AbortSignal.timeout(6_000);
    const r = await fetch(url, { signal: signal && AbortSignal.any ? AbortSignal.any([signal, late]) : late });
    if (!r.ok && r.status !== 400) throw new Error("road service");
    j = await r.json(); // 400 = "no road near": an answer too
  } catch (e) {
    if (!signal?.aborted) quietUntil = Date.now() + 60_000;
    throw e;
  }
  if (cache.size > 400) cache.clear();
  cache.set(url, j);
  return j;
}
const q = (c: readonly P[]) => c.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
const geo = (g: { coordinates?: [number, number][] } | undefined): LatLng[] => (g?.coordinates ?? []).map(([lng, lat]) => [lat, lng]);

async function onRoads(chunk: P[], signal?: AbortSignal): Promise<TrackLine[]> {
  const raw: TrackLine = { coords: coords(chunk), kind: "raw" };
  try {
    const j = await ask(`${OSRM}/match/v1/driving/${q(chunk)}?overview=full&geometries=geojson&tidy=true&gaps=ignore&radiuses=${chunk.map(() => 30).join(";")}`, signal);
    const found = (j?.matchings ?? []) as Array<{ distance: number; geometry: { coordinates: [number, number][] } }>;
    const placed = ((j?.tracepoints ?? []) as unknown[]).filter(Boolean).length;
    const total = found.reduce((m, x) => m + (Number(x.distance) || 0), 0);
    if (!found.length || placed < chunk.length * 0.6 || !believable(total, pathM(chunk)) || total < pathM(chunk) * 0.5) return [raw];
    return found.map((x) => ({ coords: geo(x.geometry), kind: "road" as const })).filter((x) => x.coords.length > 1);
  } catch {
    return [raw];
  }
}

/** The likely road over a silent stretch, or nothing when there is no sensible one. */
async function overGap(a: P, b: P, signal?: AbortSignal): Promise<TrackLine | null> {
  try {
    const j = await ask(`${OSRM}/route/v1/driving/${q([a, b])}?overview=full&geometries=geojson`, signal);
    const r = j?.routes?.[0];
    const line = geo(r?.geometry);
    return line.length > 1 && Number(r.distance) <= haversineM(a, b) * 3 + 1000 ? { coords: line, kind: "gap" } : null;
  } catch {
    return null;
  }
}

/** What can be drawn at once, before the roads are known. */
export const rawLines = (points: readonly TrackPoint[]): TrackLine[] =>
  splitTrack(cleanTrack(points)).filter((s) => s.length > 1).map((s) => ({ coords: coords(s), kind: "raw" }));

export async function snapTrack(points: readonly TrackPoint[], signal?: AbortSignal): Promise<TrackLine[]> {
  const parts = splitTrack(cleanTrack(points));
  const out: TrackLine[] = [];
  let asked = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i) {
      const gap = asked++ < MAX_CHUNKS ? await overGap(parts[i - 1]!.at(-1)!, part[0]!, signal) : null;
      if (gap) out.push(gap);
    }
    // Fixed pieces from the start of the day: while someone moves, only the last piece is asked again.
    for (let k = 0; k < part.length - 1; k += CHUNK - 1) {
      const piece = part.slice(k, k + CHUNK);
      out.push(...(asked++ < MAX_CHUNKS ? await onRoads(piece, signal) : [{ coords: coords(piece), kind: "raw" as const }]));
    }
  }
  signal?.throwIfAborted();
  return out;
}

/** The part of the drawn way between two places, so a marker moves along the road. Undefined = not on the line. */
export function wayBetween(lines: readonly TrackLine[], from: LatLng, to: LatLng): LatLng[] | undefined {
  const all = lines.flatMap((l) => l.coords).slice(-800);
  const near = (p: LatLng, lo: number) => {
    let best = -1, d = 80;
    for (let i = lo; i < all.length; i++) {
      const m = haversineM({ lat: p[0], lng: p[1] }, { lat: all[i]![0], lng: all[i]![1] });
      if (m <= d) { d = m; best = i; }
    }
    return best;
  };
  const b = near(to, 0), a = near(from, 0);
  if (a < 0 || b <= a) return undefined;
  const way = all.slice(a, b + 1);
  const long = pathM(way.map(([lat, lng]) => ({ lat, lng })));
  const direct = haversineM({ lat: from[0], lng: from[1] }, { lat: to[0], lng: to[1] });
  return long <= direct * 3 + 200 ? [from, ...way, to] : undefined;
}

/** Lines for a map. `settled` = these lines belong to these points (roads found, or known to be unavailable). */
export function useTrackLines(points: readonly TrackPoint[] | null | undefined, id: string): { lines: TrackLine[]; settled: boolean } {
  const list = points ?? [];
  const last = list[list.length - 1];
  const r = useQuery<TrackLine[]>({
    queryKey: ["track-lines", id, list.length, last?.lat ?? null, last?.lng ?? null],
    enabled: list.length > 1,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    meta: { persist: false },
    placeholderData: (before, q) => (q?.queryKey[1] === id ? before : undefined),
    queryFn: ({ signal }) => snapTrack(list, signal),
  });
  if (list.length < 2) return { lines: [], settled: true };
  return { lines: r.data ?? rawLines(list), settled: !!r.data && !r.isPlaceholderData };
}

type Layers = { polyline: (c: LatLng[], o: object) => { addTo: (g: any) => unknown } };
/** One look for every map: blue road line with a white edge, dashed where the phone was silent. Returns the drawn places. */
export function drawTrack(L: Layers, group: unknown, lines: readonly TrackLine[], color = "#2563eb"): LatLng[] {
  const look = { lineCap: "round", lineJoin: "round", interactive: false };
  for (const l of lines) if (l.kind !== "gap") L.polyline(l.coords, { ...look, color: "#fff", weight: 8, opacity: 0.85 }).addTo(group);
  for (const l of lines)
    L.polyline(l.coords, l.kind === "gap" ? { ...look, color, weight: 3, opacity: 0.55, dashArray: "2 8" } : { ...look, color, weight: 4.5, opacity: 0.95 }).addTo(group);
  return lines.flatMap((l) => l.coords);
}
