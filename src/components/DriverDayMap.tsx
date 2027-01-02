import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { LayerGroup, Map as LeafletMap, Marker } from "leaflet";
import { attachModernBasemap } from "@/lib/modern-map";
import { drawTrack, useTrackLines, wayBetween } from "@/lib/track-line";
import { glideTo } from "@/lib/map-glide";
import { selfieUrl } from "@/lib/attendance-selfie";
import { fetchDriverDay, routeKm } from "@/lib/driver-route";
import { TRIP_STATUS_LABEL, type TripStatus } from "@/lib/transport";
import { clockTime } from "@/lib/map-people";
import { indiaDate, validWorkCoordinates } from "@/lib/work-location";

/** One person's day (a driver for the transport manager; a guard or field officer from the Radar map): route line, start, end, where now, cars and duty photos. */
export function DriverDayMap({ driverId, date, radar = false }: { driverId: string; date: string; radar?: boolean }) {
  const live = date === indiaDate();
  const q = useQuery({
    queryKey: ["driver-day", driverId, date, radar],
    refetchInterval: live ? 30_000 : false,
    queryFn: () => fetchDriverDay(driverId, date, radar),
  });
  const photosQ = useQuery({
    queryKey: ["driver-day-photos", q.data?.start?.photo ?? "", q.data?.end?.photo ?? ""],
    enabled: !!(q.data?.start?.photo || q.data?.end?.photo),
    staleTime: 240_000,
    queryFn: async () => Promise.all([selfieUrl(q.data?.start?.photo), selfieUrl(q.data?.end?.photo)]),
  });
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const fitted = useRef(false);
  /** The person now: stays on the map between refreshes and moves along the road to the new place. */
  const here = useRef<Marker | null>(null);
  const way = useMemo(() => {
    const d = q.data;
    if (!d) return null;
    const last = d.last && !d.end && validWorkCoordinates(d.last.lat, d.last.lng) ? [d.last] : [];
    return [...d.points, ...last];
  }, [q.data]);
  const track = useTrackLines(way, `${driverId}:${date}`);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let detach: (() => void) | undefined;
    let observer: ResizeObserver | undefined;
    void (async () => {
      try {
        const L = await import("leaflet");
        await import("leaflet/dist/leaflet.css");
        if (cancelled || !el.current) return;
        map.current = L.map(el.current).setView([18.52, 73.86], 11);
        detach = attachModernBasemap(L as never, map.current as never) as (() => void) | undefined;
        layer.current = L.layerGroup().addTo(map.current);
        observer = new ResizeObserver(() => map.current?.invalidateSize());
        observer.observe(el.current);
        setReady(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      observer?.disconnect();
      detach?.();
      map.current?.remove();
      map.current = null;
      layer.current = null;
      here.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !q.data) return;
    let cancelled = false;
    void import("leaflet").then((L) => {
      const g = layer.current;
      if (cancelled || !g || !map.current) return;
      g.clearLayers();
      const d = q.data;
      const all: [number, number][] = [];
      const dot = (lat: number | null | undefined, lng: number | null | undefined, color: string, label: string) => {
        if (lat == null || lng == null || !validWorkCoordinates(lat, lng)) return;
        all.push([lat, lng]);
        L.circleMarker([lat, lng], { radius: 8, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1 }).bindTooltip(label).addTo(g);
      };
      all.push(...drawTrack(L as never, g, track.lines));
      dot(d.start?.lat, d.start?.lng, "#16a34a", `Started duty ${clockTime(d.start?.at ?? null) ?? ""}`);
      if (d.end) dot(d.end.lat, d.end.lng, "#dc2626", `Ended duty ${clockTime(d.end.at) ?? ""}`);
      const now = !d.end && d.last && validWorkCoordinates(d.last.lat, d.last.lng) ? d.last : null;
      if (!now) { here.current?.remove(); here.current = null; }
      else {
        const to: [number, number] = [now.lat, now.lng];
        all.push(to);
        const label = `Here at ${clockTime(now.at) ?? ""}`;
        if (!here.current) {
          here.current = L.marker(to, { zIndexOffset: 1000, icon: L.divIcon({ className: "", html: `<span class="map-here${live ? " is-live" : ""}"></span>`, iconSize: [22, 22], iconAnchor: [11, 11] }) }).bindTooltip(label).addTo(map.current);
        } else {
          here.current.setTooltipContent(label);
          // Move once the road to the new place is known, so it follows the street.
          if (track.settled) {
            const from = here.current.getLatLng();
            glideTo(here.current, to, wayBetween(track.lines, [from.lat, from.lng], to));
            if (fitted.current && !map.current.getBounds().contains(to)) map.current.panTo(to);
          }
        }
      }
      if (all.length && !fitted.current) {
        map.current.fitBounds(L.latLngBounds(all).pad(0.15), { maxZoom: 16 });
        fitted.current = true;
      }
    });
    return () => { cancelled = true; };
  }, [ready, q.data, track.lines, track.settled, live]);

  const d = q.data;
  const km = d ? routeKm(d.points) : 0;
  const photos = photosQ.data ?? [];
  return (
    <div className="space-y-3">
      <div className="relative isolate z-0 overflow-hidden rounded-[var(--r-card)]">
        <div ref={el} className="h-[300px] w-full sm:h-[360px]" role="img" aria-label="Route driven" />
        {d && !d.points.length && !d.start && <p className="absolute inset-0 z-[500] flex items-center justify-center bg-card/80 text-sm text-muted-foreground">No duty on this day.</p>}
      </div>
      {q.error || failed ? <p role="alert" className="text-sm text-destructive">The route could not load. Close and open it again.</p> : null}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />Start</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-blue-600" />{live ? "Route and where now" : "Route"}</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dotted border-blue-600" />No signal, likely road</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-600" />End</span>
      </div>
      {d && (
        <dl className="grid grid-cols-[minmax(90px,1fr)_minmax(0,2fr)] gap-2 text-sm">
          <dt className="text-muted-foreground">Route</dt>
          <dd>{d.points.length > 1 ? `About ${km.toFixed(1)} km` : "No movement recorded yet"}</dd>
          {!radar && <dt className="text-muted-foreground">Cars</dt>}
          {!radar && <dd>{d.cars.length ? d.cars.map((c, i) => <span key={i} className="block">{[c.number, c.to_place].filter(Boolean).join(" → ")} · {TRIP_STATUS_LABEL[c.status as TripStatus] ?? c.status}{c.from ? ` · ${clockTime(c.from)}${c.to ? ` to ${clockTime(c.to)}` : ""}` : ""}</span>) : "No car given"}</dd>}
        </dl>
      )}
      {photos.some(Boolean) && (
        <div className="flex gap-3">
          {(["Start photo", "End photo"] as const).map((label, i) => photos[i] && (
            <figure key={label} className="w-28">
              <img src={photos[i] ?? ""} alt={label} className="aspect-[3/4] w-full rounded-xl object-cover" />
              <figcaption className="mt-1 text-xs text-muted-foreground">{label}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
