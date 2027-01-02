import { glideTo } from "@/lib/map-glide";
import { drawTrack, wayBetween, type TrackLine } from "@/lib/track-line";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap, Marker } from "leaflet";
import { attachModernBasemap } from "@/lib/modern-map";
import { clusterPeople, isOneSpot, type BoardPerson } from "@/lib/control-room";
import { validWorkCoordinates } from "@/lib/work-location";
import { initialsOf } from "@/components/RegisterCard";
import { photoOf, usePhotoVersion, wantPhotos } from "@/components/control-room/PersonPhoto";

export type RouteStop = { lat: number; lng: number; mark: string; color: string; label: string };
export type DayRoute = { lines: TrackLine[]; stops: RouteStop[] };
/** One pin, or the people joined into one number. */
export type MapHover = { people: BoardPerson[]; x: number; y: number };
type Pad = { left: number; top: number; bottom: number; edge: number };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Only draws: which people, who is open and which route come from the page. */
export function ControlRoomMap({
  people,
  openId,
  route,
  fitKey,
  recentre,
  pad,
  touch,
  onHover,
  onOpen,
  onGroup,
}: {
  people: BoardPerson[];
  openId: string | null;
  route: DayRoute | null;
  /** A new value moves the picture so everyone shown fits. */
  fitKey: string;
  /** Counts up when "Show on the map" is pressed for the open person. */
  recentre: number;
  pad: Pad;
  /** Phones cannot hover: a tap on a small group opens its list straight away. */
  touch?: boolean;
  onHover: (h: MapHover | null) => void;
  onOpen: (id: string) => void;
  onGroup: (ids: string[]) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const markers = useRef(new Map<string, { m: Marker; sig: string }>());
  const layer = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState(0);
  const photos = usePhotoVersion();
  const cb = useRef({ onHover, onOpen, onGroup, pad, touch });
  cb.current = { onHover, onOpen, onGroup, pad, touch };

  useEffect(() => {
    let gone = false;
    let detach: (() => void) | undefined;
    let size: ResizeObserver | undefined;
    void (async () => {
      try {
        const lib = await import("leaflet");
        await import("leaflet/dist/leaflet.css");
        if (gone || !el.current) return;
        L.current = lib;
        const m = lib.map(el.current, { center: [20.6, 76.5], zoom: 5, zoomControl: false, maxZoom: 19, minZoom: 3 });
        map.current = m;
        detach = attachModernBasemap(lib as never, m as never);
        lib.control.zoom({ position: "topright" }).addTo(m);
        // + and - keep the middle of the part you can see: the list covers the left (phones: the bottom).
        const step = (by: number) => {
          const p = cb.current.pad;
          const size = m.getSize();
          return m.setZoomAround(lib.point((p.left + size.x) / 2, (p.top + size.y - p.bottom) / 2), m.getZoom() + by);
        };
        m.zoomIn = (by) => step(by ?? 1);
        m.zoomOut = (by) => step(-(by ?? 1));
        layer.current = lib.layerGroup().addTo(m);
        m.on("moveend zoomend", () => setView((v) => v + 1));
        m.on("movestart zoomstart", () => cb.current.onHover(null));
        size = new ResizeObserver(() => m.invalidateSize());
        size.observe(el.current);
        setReady(true);
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    const kept = markers.current;
    return () => {
      gone = true;
      size?.disconnect();
      detach?.();
      map.current?.remove();
      map.current = null;
      kept.clear();
    };
  }, []);

  // Pins: only what is in the picture, near people joined into one number. Unchanged pins are left alone (they keep blinking).
  useEffect(() => {
    const m = map.current;
    const lib = L.current;
    if (!ready || !m || !lib) return;
    const zoom = m.getZoom();
    const box = m.getBounds().pad(0.2);
    const open = people.find((p) => p.id === openId);
    const groups = clusterPeople(people.filter((p) => p.id !== openId), zoom);
    if (open && validWorkCoordinates(open.lat ?? null, open.lng ?? null)) groups.push({ key: open.id, lat: open.lat!, lng: open.lng!, members: [open] });
    const seen = new Set<string>();
    const singles: BoardPerson[] = [];
    for (const g of groups) {
      if (!box.contains([g.lat, g.lng])) continue;
      const one = g.members.length === 1 ? g.members[0] : null;
      if (one) singles.push(one);
      const dim = !!openId && one?.id !== openId;
      const alerts = g.members.reduce((n, p) => n + ((p.missed ?? 0) > 0 ? 1 : 0), 0);
      const alert = alerts ? `<span class="cr-pin-alert">!</span>` : "";
      const url = one ? photoOf(one.id) : null;
      const html = one
        ? `<span class="cr-pin cr-pin-${one.kind} ${one.on ? "is-on" : "is-off"}${dim ? " is-dim" : ""}${one.id === openId ? " is-open" : ""}"><span class="cr-pin-face">${url ? `<img src="${esc(url)}" alt="" onerror="this.replaceWith('${esc(initialsOf(one.name))}')">` : esc(initialsOf(one.name))}</span>${alert}</span>`
        : `<span class="cr-group${g.members.every((p) => p.kind === g.members[0].kind) ? ` cr-group-${g.members[0].kind}` : ""}${dim ? " is-dim" : ""}"><b>${g.members.length}</b>${alert}</span>`;
      const key = one ? one.id : `g:${g.key}`;
      seen.add(key);
      const label = one ? `${one.name}, ${one.on ? "on duty" : "duty ended"}` : `${g.members.length} people here`;
      const old = markers.current.get(key);
      let mk = old?.m;
      if (!mk) {
        mk = lib.marker([g.lat, g.lng], { keyboard: true, riseOnHover: true }).addTo(m);
        markers.current.set(key, { m: mk, sig: "" });
      } else if (one) glideTo(mk, [g.lat, g.lng], one.id === openId && route ? wayBetween(route.lines, [mk.getLatLng().lat, mk.getLatLng().lng], [g.lat, g.lng]) : undefined);
      else mk.setLatLng([g.lat, g.lng]);
      const entry = markers.current.get(key)!;
      if (entry.sig !== html) {
        const s = one ? 40 : 46;
        mk.setIcon(lib.divIcon({ className: "rmap-pin-wrap", html, iconSize: [s, s], iconAnchor: [s / 2, s / 2] }));
        entry.sig = html;
      }
      mk.setZIndexOffset(one?.id === openId ? 1000 : 0);
      mk.getElement()?.setAttribute("aria-label", label);
      mk.off();
      mk.on("mouseover", () => {
        const pt = m.latLngToContainerPoint([g.lat, g.lng]);
        cb.current.onHover({ people: g.members, x: pt.x, y: pt.y });
      });
      mk.on("mouseout", () => cb.current.onHover(null));
      if (one) {
        mk.on("click", () => cb.current.onOpen(one.id));
      } else {
        mk.on("click", () => {
          if (isOneSpot(g.members) || m.getZoom() >= 17 || (cb.current.touch && g.members.length <= 12)) return cb.current.onGroup(g.members.map((p) => p.id));
          const p = cb.current.pad;
          m.fitBounds(lib.latLngBounds(g.members.map((x) => [x.lat!, x.lng!] as [number, number])), { paddingTopLeft: [p.left + p.edge, p.top + p.edge], paddingBottomRight: [p.edge, p.bottom + p.edge], maxZoom: 18 });
        });
      }
    }
    for (const [key, x] of markers.current)
      if (!seen.has(key)) {
        x.m.remove();
        markers.current.delete(key);
      }
    wantPhotos(singles.map((p) => ({ id: p.id, selfie: p.selfie })));
  }, [ready, people, openId, view, photos, route]);

  // One picture for everyone: on first load and when the tile changes, not at every refresh.
  const fitted = useRef("");
  useEffect(() => {
    const m = map.current;
    const lib = L.current;
    if (!ready || !m || !lib || openId || fitted.current === fitKey) return;
    const pts = people.filter((p) => validWorkCoordinates(p.lat ?? null, p.lng ?? null)).map((p) => [p.lat!, p.lng!] as [number, number]);
    if (!pts.length) return;
    m.fitBounds(lib.latLngBounds(pts), { paddingTopLeft: [pad.left + pad.edge, pad.top + pad.edge], paddingBottomRight: [pad.edge, pad.bottom + pad.edge], maxZoom: 15, animate: !!fitted.current });
    fitted.current = fitKey;
  }, [ready, people, fitKey, openId, pad]);

  // Someone opened: go there once, then show the day's route.
  const went = useRef("");
  const openPerson = people.find((p) => p.id === openId);
  useEffect(() => {
    const m = map.current;
    const lib = L.current;
    if (!ready || !m || !lib || !layer.current) return;
    layer.current.clearLayers();
    if (!openId) {
      went.current = "";
      return;
    }
    const pts: [number, number][] = [];
    if (route) {
      pts.push(...drawTrack(lib as never, layer.current, route.lines));
      for (const s of route.stops) {
        pts.push([s.lat, s.lng]);
        lib
          .marker([s.lat, s.lng], { icon: lib.divIcon({ className: "rmap-pin-wrap", html: `<span class="cr-dot" style="background:${s.color}">${esc(s.mark)}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] }) })
          .bindTooltip(esc(s.label))
          .addTo(layer.current);
      }
    }
    if (openPerson && validWorkCoordinates(openPerson.lat ?? null, openPerson.lng ?? null)) pts.push([openPerson.lat!, openPerson.lng!]);
    const stage = `${openId}:${route ? "route" : "pin"}:${route?.stops[0]?.label ?? ""}`;
    if (!pts.length || went.current === stage) return;
    went.current = stage;
    const p = cb.current.pad;
    m.fitBounds(lib.latLngBounds(pts), { paddingTopLeft: [p.left + p.edge, p.top + p.edge], paddingBottomRight: [p.edge, p.bottom + p.edge], maxZoom: 16 });
  }, [ready, openId, route, openPerson]);

  const lastCentre = useRef(recentre);
  useEffect(() => {
    if (lastCentre.current === recentre) return;
    lastCentre.current = recentre;
    const m = map.current;
    if (!m || !L.current || openPerson?.lat == null || openPerson.lng == null) return;
    const p = cb.current.pad;
    m.fitBounds(L.current.latLngBounds([[openPerson.lat, openPerson.lng]]), { paddingTopLeft: [p.left, p.top], paddingBottomRight: [0, p.bottom], maxZoom: 17 });
  }, [recentre, openPerson]);

  return (
    <>
      <div ref={el} className="absolute inset-0 z-0" role="region" aria-label="Map of people on duty" />
      {failed && <p role="alert" className="absolute inset-x-0 top-1/2 z-[500] text-center text-sm text-destructive">The map could not load. The list still works.</p>}
    </>
  );
}
