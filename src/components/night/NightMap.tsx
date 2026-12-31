import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import { attachModernBasemap } from "@/lib/modern-map";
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
    return () => { off = true; detach?.(); map.current?.remove(); map.current = null; layer.current = null; };
  }, []);
  useEffect(() => {
    const L = lib.current, m = map.current, g = layer.current;
    if (!ready || !L || !m || !g) return;
    g.clearLayers();
    const pts: [number, number][] = [];
    const mark = (lat: number, lng: number, html: string, popup: string, z = 0) => { L.marker([lat, lng], { zIndexOffset: z, icon: L.divIcon({ className: "", html, iconAnchor: [13, 13] }) }).bindPopup(popup).addTo(g); pts.push([lat, lng]); };
    for (const r of routes) {
      if (r.trail.length > 1) L.polyline(r.trail, { color: "#2563eb", weight: 4, opacity: 0.6 }).addTo(g);
      r.stops.forEach((s, i) => { if (s.lat != null && s.lng != null) mark(Number(s.lat), Number(s.lng), pin(s.status === "done" ? "#16a34a" : s.urgent ? "#dc2626" : "#64748b", String(i + 1)), `<b>${escapeHtml(s.site)}</b><br>${escapeHtml(r.officer)}`); });
      if (r.last_lat != null && r.last_lng != null) mark(r.last_lat, r.last_lng, pin("#2563eb", escapeHtml(r.officer.split(" ")[0] ?? "")), `<b>${escapeHtml(r.officer)}</b>`, 1000);
    }
    // Fit once per list; after that the person's own zoom stays while places refresh.
    const key = routes.map((r) => r.id + r.stops.length).join();
    if (pts.length && fitted.current !== key) { fitted.current = key; m.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [36, 72], paddingBottomRight: [36, 36], maxZoom: 15, animate: false }); }
    const t = setTimeout(() => m.invalidateSize({ animate: false }), 50);
    return () => clearTimeout(t);
  }, [ready, routes]);
  return <div ref={el} aria-label="Night route map" className={className ?? "relative isolate z-0 h-[320px] w-full overflow-hidden rounded-2xl sm:h-[420px]"} />;
}
