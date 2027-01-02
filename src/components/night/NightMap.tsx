import { useEffect, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import type * as Leaflet from "leaflet";
import { attachModernBasemap } from "@/lib/modern-map";
import { drawTrack, rawLines, snapTrack, wayBetween, type TrackLine } from "@/lib/track-line";
import { glideTo } from "@/lib/map-glide";
import type { NightRoute } from "@/lib/night-route";
import { escapeHtml } from "@/components/night/escape";

const pin = (color: string, text: string) => `<div style="background:${color};color:#fff;border:2px solid #fff;border-radius:999px;min-width:26px;height:26px;padding:0 7px;display:inline-flex;align-items:center;justify-content:center;font:600 12px system-ui;box-shadow:0 1px 5px rgb(0 0 0/.35);white-space:nowrap">${text}</div>`;

/** Live night map: every officer, the way they went, and each site (green = checked, red = urgent, grey = to do). */
export function NightMap({ routes, className }: { routes: NightRoute[]; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const lib = useRef<typeof Leaflet | null>(null);
  const fitted = useRef("");
  const [ready, setReady] = useState(false);
  const officers = useRef(new Map<string, Leaflet.Marker>());
  const last = useRef(new Map<string, TrackLine[]>());
  const points = routes.map((r) => r.trail.map(([lat, lng]) => ({ lat, lng })));
  const roads = useQueries({ queries: routes.map((r, i) => ({ queryKey: ["track-lines", `night:${r.id}`, r.trail.length], enabled: r.trail.length > 1, staleTime: Infinity, queryFn: () => snapTrack(points[i]!) })) });
  const found = roads.map((x, i) => `${routes[i]?.id}:${x.dataUpdatedAt}`).join();
  useEffect(() => {
    let off = false;
    let detach: (() => void) | undefined;
    void (async () => {
      try {
        const L = await import("leaflet");
        await import("leaflet/dist/leaflet.css");
        if (off || !el.current || map.current) return;
        lib.current = L;
        const m = L.map(el.current, { zoomControl: true }).setView([18.52, 73.86], 11);
        detach = attachModernBasemap(L as never, m);
        layer.current = L.layerGroup().addTo(m);
        map.current = m;
        setReady(true);
      } catch { /* the list below still shows everything */ }
    })();
    const kept = officers.current;
    return () => { off = true; kept.clear(); detach?.(); map.current?.remove(); map.current = null; layer.current = null; };
  }, []);
  useEffect(() => {
    const L = lib.current, m = map.current, g = layer.current;
    if (!ready || !L || !m || !g) return;
    g.clearLayers();
    const pts: [number, number][] = [];
    const mark = (lat: number, lng: number, html: string, popup: string, z = 0) => { L.marker([lat, lng], { zIndexOffset: z, icon: L.divIcon({ className: "", html, iconAnchor: [13, 13] }) }).bindPopup(popup).addTo(g); pts.push([lat, lng]); };
    const seen = new Set<string>();
    routes.forEach((r, n) => {
      // While the new piece is matched to the road the last drawn way stays.
      const lines = roads[n]?.data ?? last.current.get(r.id) ?? rawLines(points[n]!);
      if (roads[n]?.data) last.current.set(r.id, lines);
      drawTrack(L as never, g, lines);
      r.stops.forEach((s, i) => { if (s.lat != null && s.lng != null) mark(Number(s.lat), Number(s.lng), pin(s.status === "done" ? "#16a34a" : s.urgent ? "#dc2626" : "#64748b", String(i + 1)), `<b>${escapeHtml(s.site)}</b><br>${escapeHtml(r.officer)}`); });
      if (r.last_lat != null && r.last_lng != null) {
        const to: [number, number] = [Number(r.last_lat), Number(r.last_lng)];
        seen.add(r.id);
        pts.push(to);
        const old = officers.current.get(r.id);
        if (old) { const a = old.getLatLng(); glideTo(old, to, wayBetween(lines, [a.lat, a.lng], to)); }
        else officers.current.set(r.id, L.marker(to, { zIndexOffset: 1000, icon: L.divIcon({ className: "", html: pin("#2563eb", escapeHtml(r.officer.split(" ")[0] ?? "")), iconAnchor: [13, 13] }) }).bindPopup(`<b>${escapeHtml(r.officer)}</b>`).addTo(m));
      }
    });
    for (const [id, mk] of officers.current) if (!seen.has(id)) { mk.remove(); officers.current.delete(id); }
    // Fit once per list; after that the person's own zoom stays while places refresh.
    const key = routes.map((r) => r.id + r.stops.length).join();
    if (pts.length && fitted.current !== key) { fitted.current = key; m.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [36, 72], paddingBottomRight: [36, 36], maxZoom: 15, animate: false }); }
    const t = setTimeout(() => m.invalidateSize({ animate: false }), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, routes, found]);
  return <div ref={el} aria-label="Night route map" className={className ?? "relative isolate z-0 h-[320px] w-full overflow-hidden rounded-2xl sm:h-[420px]"} />;
}
