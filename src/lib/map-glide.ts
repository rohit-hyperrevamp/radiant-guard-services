import { haversineM } from "@/lib/travel-distance";
import type { LatLng } from "@/lib/track-line";

type Mk = { getLatLng: () => { lat: number; lng: number }; setLatLng: (p: LatLng) => unknown; getElement?: () => unknown };
const running = new WeakMap<object, { frame: number; to: LatLng }>();

/** Place along a way, 0 = start, 1 = end. */
export function along(way: readonly LatLng[], t: number): LatLng {
  const legs = way.slice(1).map((p, i) => haversineM({ lat: way[i]![0], lng: way[i]![1] }, { lat: p[0], lng: p[1] }));
  let left = legs.reduce((a, b) => a + b, 0) * Math.min(1, Math.max(0, t));
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]!;
    if (left <= leg && leg > 0) {
      const a = way[i]!, b = way[i + 1]!, k = left / leg;
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    }
    left -= leg;
  }
  return way[way.length - 1]!;
}

/** Moves a marker to its new place (along the road when known) instead of jumping. At once for tiny, huge, hidden or unwanted movement. */
export function glideTo(marker: Mk, to: LatLng, way?: readonly LatLng[]) {
  const now = running.get(marker);
  if (now && now.to[0] === to[0] && now.to[1] === to[1]) return;
  if (now) cancelAnimationFrame(now.frame);
  running.delete(marker);
  const from = marker.getLatLng();
  const m = haversineM(from, { lat: to[0], lng: to[1] });
  const still = typeof window === "undefined" || document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (still || m < 3 || m > 8000) { marker.setLatLng(to); return; }
  const path: readonly LatLng[] = way && way.length > 1 ? [[from.lat, from.lng], ...way] : [[from.lat, from.lng], to];
  const long = Math.min(6000, 1500 + m * 5);
  const began = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - began) / long);
    const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    if (marker.getElement && !marker.getElement()) { running.delete(marker); return; } // the map was closed
    marker.setLatLng(k >= 1 ? to : along(path, ease));
    if (k >= 1) running.delete(marker);
    else running.set(marker, { frame: requestAnimationFrame(step), to });
  };
  running.set(marker, { frame: requestAnimationFrame(step), to });
}
