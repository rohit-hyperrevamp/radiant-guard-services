/**
 * Modern basemap for every Leaflet map in the app (radar, work team map, officer day map,
 * expenses). One call replaces the old OpenStreetMap tiles:
 *
 *   const detach = attachModernBasemap(L, map);   // on unmount: detach()
 *
 * - "Map": clean Esri canvas — light grey in light mode, dark grey in dark mode — switches
 *   by itself when the app theme changes (watches the `dark` class on <html>). No API key.
 * - "Satellite": Esri World Imagery with place labels on top (hybrid).
 * - "Terrain": Esri World Topographic (relief, parks, building shapes).
 * A pill switcher sits in the top-right corner; the choice is remembered per device.
 */
import type * as Leaflet from "leaflet";

export type BasemapKind = "map" | "satellite" | "terrain";
const KEY = "radiant.map.basemap";
const CANVAS_ATTR = "Esri, HERE, Garmin, © OpenStreetMap contributors";
const ESRI_ATTR = "Imagery © Esri, Maxar, Earthstar Geographics";

const isDark = () => typeof document !== "undefined" && document.documentElement.classList.contains("dark");

function readKind(): BasemapKind {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "map" || v === "satellite" || v === "terrain") return v;
  } catch {
    /* ignore */
  }
  return "map";
}

type L = typeof Leaflet;

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";

function layersFor(L: L, kind: BasemapKind, dark: boolean): Leaflet.TileLayer[] {
  const common = { maxZoom: 19, maxNativeZoom: 16, crossOrigin: true as const };
  const labels = (path: string) => L.tileLayer(`${ESRI}/${path}/MapServer/tile/{z}/{y}/{x}`, { ...common, pane: "overlayPane", attribution: "" });
  if (kind === "satellite")
    return [
      L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { ...common, maxNativeZoom: 19, attribution: ESRI_ATTR }),
      labels("Reference/World_Boundaries_and_Places"),
    ];
  if (kind === "terrain")
    return [
      L.tileLayer(`${ESRI}/World_Topo_Map/MapServer/tile/{z}/{y}/{x}`, {
        ...common,
        maxNativeZoom: 19,
        attribution: "Tiles © Esri — Esri, HERE, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors",
        className: dark ? "rmap-dim" : undefined,
      }),
    ];
  // Clean canvas map: light grey by day, dark grey at night, with labels above.
  return dark
    ? [
        L.tileLayer(`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { ...common, attribution: CANVAS_ATTR }),
        labels("Canvas/World_Dark_Gray_Reference"),
      ]
    : [
        L.tileLayer(`${ESRI}/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { ...common, attribution: CANVAS_ATTR }),
        labels("Canvas/World_Light_Gray_Reference"),
      ];
}

const LABELS: Record<BasemapKind, string> = { map: "Map", satellite: "Satellite", terrain: "Terrain" };

export function attachModernBasemap(L: L, map: Leaflet.Map, opts: { initial?: BasemapKind; switcher?: boolean } = {}): () => void {
  let kind: BasemapKind = opts.initial ?? readKind();
  let dark = isDark();
  let active: Leaflet.TileLayer[] = [];
  const container = map.getContainer();
  container.classList.add("rmap");

  const render = () => {
    active.forEach((l) => l.remove());
    active = layersFor(L, kind, dark);
    active.forEach((l) => l.addTo(map));
    // Keep base tiles under markers/paths.
    active.forEach((l, i) => (i === 0 ? l.bringToBack() : undefined));
    container.dataset.basemap = kind;
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
  };

  const buttons: HTMLButtonElement[] = [];
  let control: Leaflet.Control | null = null;
  if (opts.switcher !== false) {
    const Switcher = L.Control.extend({
      onAdd() {
        const el = L.DomUtil.create("div", "rmap-switch");
        el.setAttribute("role", "group");
        el.setAttribute("aria-label", "Map view");
        (Object.keys(LABELS) as BasemapKind[]).forEach((k) => {
          const b = L.DomUtil.create("button", "rmap-switch-btn", el) as HTMLButtonElement;
          b.type = "button";
          b.textContent = LABELS[k];
          b.dataset.kind = k;
          b.onclick = (e) => {
            e.preventDefault();
            kind = k;
            try {
              localStorage.setItem(KEY, k);
            } catch {
              /* ignore */
            }
            render();
          };
          buttons.push(b);
        });
        L.DomEvent.disableClickPropagation(el);
        L.DomEvent.disableScrollPropagation(el);
        return el;
      },
    });
    control = new Switcher({ position: "topright" });
    control.addTo(map);
  }

  render();

  // Follow the app's light / dark mode.
  const observer = new MutationObserver(() => {
    const next = isDark();
    if (next !== dark) {
      dark = next;
      render();
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  let detached = false;
  const detach = () => {
    if (detached) return;
    detached = true;
    observer.disconnect();
    active.forEach((l) => l.remove());
    control?.remove();
  };
  // map.remove() fires "unload": stop following the theme for maps that are gone.
  map.once("unload", () => {
    detached = true;
    observer.disconnect();
  });
  return detach;
}
