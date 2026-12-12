import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { attachModernBasemap } from "@/lib/modern-map";
import { roadRoute } from "@/lib/road-route";

type Pt = { lat: number; lng: number };

const pin = (bg: string, label: string) =>
  `<div style="background:${bg};color:#fff;border:2px solid #fff;border-radius:9999px;min-width:28px;height:28px;padding:0 7px;display:flex;align-items:center;justify-content:center;font:700 11px system-ui;box-shadow:0 1px 4px rgba(0,0,0,.4)">${label}</div>`;

/**
 * Route from the officer's position to the chosen client site. Road geometry comes from the
 * shared OSRM helper (rounded to ~100 m so a moving phone does not re-route every fix); a dashed
 * straight line is drawn when routing is unavailable.
 */
export function VisitRouteMap({
  from,
  to,
  siteName,
  onRoute,
}: {
  from: Pt | null;
  to: Pt | null;
  siteName: string;
  onRoute?: (meters: number | null) => void;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const key =
    from && to ? [from.lat, from.lng, to.lat, to.lng].map((n) => n.toFixed(3)).join(",") : null;
  const routeQ = useQuery({
    queryKey: ["radar-visit-route", key],
    enabled: !!key,
    staleTime: 10 * 60_000,
    queryFn: async () =>
      from && to
        ? await roadRoute([
            [from.lat, from.lng],
            [to.lat, to.lng],
          ])
        : null,
  });
  useEffect(() => {
    if (!onRoute) return;
    onRoute(routeQ.data?.meters ?? null);
  }, [routeQ.data, onRoute]);

  useEffect(() => {
    let cancelled = false;
    let detach: (() => void) | undefined;
    void (async () => {
      try {
        const leaflet = await import("leaflet");
        await import("leaflet/dist/leaflet.css");
        if (cancelled || !el.current || map.current) return;
        L.current = leaflet;
        const m = leaflet
          .map(el.current, { zoomControl: true })
          .setView([to?.lat ?? 19.07, to?.lng ?? 72.87], 13);
        detach = attachModernBasemap(leaflet as never, m);
        layer.current = leaflet.layerGroup().addTo(m);
        map.current = m;
        setReady(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      detach?.();
      map.current?.remove();
      map.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const leaflet = L.current;
    const m = map.current;
    const g = layer.current;
    if (!ready || !leaflet || !m || !g) return;
    g.clearLayers();
    const pts: [number, number][] = [];
    if (from && to) {
      const road = routeQ.data?.coords;
      const line: [number, number][] = road?.length
        ? road
        : [
            [from.lat, from.lng],
            [to.lat, to.lng],
          ];
      leaflet
        .polyline(
          line,
          road?.length
            ? { color: "#2563eb", weight: 5, opacity: 0.85 }
            : { color: "#2563eb", weight: 4, opacity: 0.6, dashArray: "6 8" },
        )
        .addTo(g);
      pts.push(...line);
    }
    if (from) {
      leaflet
        .marker([from.lat, from.lng], {
          icon: leaflet.divIcon({
            className: "",
            html: pin("#0284c7", "You"),
            iconSize: [36, 28],
            iconAnchor: [18, 14],
          }),
        })
        .bindPopup("<b>You are here</b>")
        .addTo(g);
      pts.push([from.lat, from.lng]);
    }
    if (to) {
      const safe = siteName.replace(/[<>&"]/g, "");
      leaflet
        .marker([to.lat, to.lng], {
          icon: leaflet.divIcon({
            className: "",
            html: pin("#dc2626", "Site"),
            iconSize: [36, 28],
            iconAnchor: [18, 14],
          }),
        })
        .bindPopup(`<b>${safe}</b>`)
        .addTo(g);
      pts.push([to.lat, to.lng]);
    }
    if (pts.length === 1) m.setView(pts[0], 15);
    else if (pts.length > 1)
      m.fitBounds(leaflet.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 });
    setTimeout(() => m.invalidateSize(), 50);
  }, [ready, from?.lat, from?.lng, to?.lat, to?.lng, routeQ.data, siteName]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed)
    return (
      <p className="rounded-2xl bg-secondary/50 p-4 text-sm text-muted-foreground">
        The map could not load. Use “Open in Maps” for directions.
      </p>
    );
  return (
    <div
      ref={el}
      className="relative isolate z-0 h-[260px] w-full overflow-hidden rounded-2xl sm:h-[340px]"
      aria-label={`Route to ${siteName}`}
    />
  );
}
