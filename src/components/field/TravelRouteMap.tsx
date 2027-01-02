import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import { attachModernBasemap } from "@/lib/modern-map";
import { drawTrack, rawLines, snapTrack, type TrackLine } from "@/lib/track-line";
import { cn } from "@/lib/utils";

export type RoutePoint = { lat: number; lng: number; trip_id?: string };

const COLOURS = ["#0ea5e9", "#8b5cf6", "#f97316", "#10b981", "#e11d48"];

/**
 * Travel route on the app's Leaflet map (modern basemap): one line per trip,
 * green start pin, red end pin. Used by the officer's Travel card and by the
 * transport team's "View route".
 */
export function TravelRouteMap({
  points,
  className,
  follow = false,
}: {
  points: RoutePoint[];
  className?: string;
  follow?: boolean;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const fitted = useRef(false);
  const roads = useRef(new Map<string, TrackLine[]>());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let detach: (() => void) | null = null;
    void (async () => {
      const L = (await import("leaflet")).default;
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !el.current) return;
      LRef.current = L;
      const map = L.map(el.current, {
        center: [22.9734, 78.6569],
        zoom: 5,
        attributionControl: true,
      });
      detach = attachModernBasemap(L, map, { switcher: false });
      mapRef.current = map;
      setReady(true);
    })();
    return () => {
      cancelled = true;
      detach?.();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map) return;
    const layers: Leaflet.Layer[] = [];
    let off = false;
    const byTrip = new Map<string, RoutePoint[]>();
    for (const p of points) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
      const k = p.trip_id ?? "_";
      byTrip.set(k, [...(byTrip.get(k) ?? []), p]);
    }
    const all: Array<[number, number]> = [];
    [...byTrip.entries()].forEach(([id, line], i) => {
      all.push(...line.map((p) => [p.lat, p.lng] as [number, number]));
      const g = L.layerGroup().addTo(map);
      layers.push(g);
      const draw = (lines: TrackLine[]) => { g.clearLayers(); drawTrack(L as never, g, lines, COLOURS[i % COLOURS.length]); };
      // The last road line stays while the new piece is matched; the recorded points show until then.
      draw(roads.current.get(id) ?? rawLines(line));
      if (line.length > 1) void snapTrack(line).then((lines) => { if (!off) { roads.current.set(id, lines); draw(lines); } });
    });
    const pin = (at: [number, number], bg: string, label: string) =>
      L.marker(at, {
        icon: L.divIcon({
          className: "travel-route-pin",
          html: `<div style="width:24px;height:24px;border-radius:50%;background:${bg};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,.25)">${label}</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
      }).addTo(map);
    if (all.length) {
      layers.push(pin(all[0], "#059669", "S"));
      if (all.length > 1) layers.push(pin(all[all.length - 1], "#e11d48", follow ? "•" : "E"));
      if (follow && fitted.current) map.panTo(all[all.length - 1]);
      else if (all.length === 1) map.setView(all[0], 15);
      else map.fitBounds(L.latLngBounds(all).pad(0.2), { maxZoom: 16 });
      fitted.current = true;
    }
    return () => {
      off = true;
      for (const l of layers) map.removeLayer(l);
    };
  }, [ready, points, follow]);

  return (
    <div
      ref={el}
      className={cn("relative z-0 w-full overflow-hidden rounded-2xl bg-muted", className)}
      aria-label="Travel route map"
      role="img"
    />
  );
}
