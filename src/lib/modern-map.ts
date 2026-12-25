/**
 * Modern basemap for every Leaflet map in the app (radar, work team map, officer day map,
 * expenses). FREE sources only — no API keys, no paid plans, commercial use allowed with the
 * credit line shown on the map:
 *
 *   const detach = attachModernBasemap(L, map);   // on unmount: detach()
 *
 * - "Map":       OpenFreeMap vector map — Positron (light) by day, Dark at night; switches by
 *                itself when the app theme changes (watches the `dark` class on <html>).
 * - "Streets":   OpenFreeMap Liberty — colourful streets with building shapes.
 * - "Satellite": EOX Sentinel-2 cloudless 2016 imagery (CC BY 4.0) with OpenFreeMap labels.
 * - "Terrain":   OpenTopoMap relief map (CC BY-SA).
 * Vector views are drawn by MapLibre inside Leaflet (loaded on demand). A pill switcher sits
 * in the top-right corner; the choice is remembered per device.
 */
import type * as Leaflet from "leaflet";

export type BasemapKind = "map" | "streets" | "satellite" | "terrain";
const KEY = "radiant.map.basemap";
const OFM = "https://tiles.openfreemap.org";
const OFM_ATTR = '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const S2_ATTR = '<a href="https://s2maps.eu" target="_blank" rel="noreferrer">Sentinel-2 cloudless 2016</a> by EOX (Contains modified Copernicus Sentinel data 2016)';
const TOPO_ATTR = 'Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors, SRTM | Style © <a href="https://opentopomap.org" target="_blank" rel="noreferrer">OpenTopoMap</a> (CC-BY-SA)';

const LABELS: Record<BasemapKind, string> = { map: "Map", streets: "Streets", satellite: "Satellite", terrain: "Terrain" };

const isDark = () => typeof document !== "undefined" && document.documentElement.classList.contains("dark");

function readKind(): BasemapKind {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "map" || v === "streets" || v === "satellite" || v === "terrain") return v;
  } catch {
    /* ignore */
  }
  return "map";
}

type L = typeof Leaflet;

/* Satellite: Sentinel-2 imagery underneath, OpenFreeMap place/road labels on top. */
let labelLayers: Promise<unknown[]> | null = null;
function satelliteLabels(): Promise<unknown[]> {
  labelLayers ??= fetch(`${OFM}/styles/dark`)
    .then((r) => r.json())
    .then((s: { layers: Array<{ type: string }> }) => s.layers.filter((l) => l.type === "symbol"))
    .catch(() => []);
  return labelLayers;
}

let webgl: boolean | null = null;
/** Can this device draw the vector map? Asked before the layer is made: MapLibre fails only when the layer
 *  is put on the map, and taking the half-made layer off again crashed the whole page (26-Dec). */
export function canDrawVectorMap(): boolean {
  if (webgl !== null) return webgl;
  try {
    const gl = document.createElement("canvas").getContext("webgl2") ?? document.createElement("canvas").getContext("webgl");
    webgl = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl = false;
  }
  return webgl;
}

async function vectorLayer(style: string | object, attribution: string): Promise<Leaflet.Layer> {
  const [{ maplibreGL }] = await Promise.all([
    import("@maplibre/maplibre-gl-leaflet"),
    import("maplibre-gl/dist/maplibre-gl.css"),
  ]);
  return maplibreGL({ style: style as never, attribution } as never) as unknown as Leaflet.Layer;
}

async function layerFor(L: L, kind: BasemapKind, dark: boolean): Promise<Leaflet.Layer> {
  if (kind === "terrain" || !canDrawVectorMap())
    return L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
      subdomains: "abc",
      maxZoom: 19,
      maxNativeZoom: 17,
      attribution: TOPO_ATTR,
      className: dark ? "rmap-dim" : undefined,
    });
  if (kind === "satellite") {
    const symbols = await satelliteLabels();
    return vectorLayer(
      {
        version: 8,
        glyphs: `${OFM}/fonts/{fontstack}/{range}.pbf`,
        sprite: `${OFM}/sprites/ofm_f384/ofm`,
        sources: {
          s2: {
            type: "raster",
            tileSize: 256,
            maxzoom: 15,
            attribution: S2_ATTR,
            tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg"],
          },
          openmaptiles: { type: "vector", url: `${OFM}/planet` },
        },
        layers: [{ id: "s2", type: "raster", source: "s2" }, ...symbols],
      },
      `${S2_ATTR} · ${OFM_ATTR}`,
    );
  }
  const style = kind === "streets" ? "liberty" : dark ? "dark" : "positron";
  return vectorLayer(`${OFM}/styles/${style}`, OFM_ATTR);
}

export function attachModernBasemap(L: L, map: Leaflet.Map, opts: { initial?: BasemapKind; switcher?: boolean } = {}): () => void {
  let kind: BasemapKind = opts.initial ?? readKind();
  let dark = isDark();
  let active: Leaflet.Layer | null = null;
  let token = 0;
  let detached = false;
  const container = map.getContainer();
  container.classList.add("rmap");
  const buttons: HTMLButtonElement[] = [];

  const render = async () => {
    const mine = ++token;
    container.dataset.basemap = kind;
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
    let next: Leaflet.Layer;
    try {
      next = await layerFor(L, kind, dark);
    } catch {
      // Vector rendering unavailable (old browser / no WebGL): fall back to the relief map.
      next = await layerFor(L, "terrain", dark);
    }
    if (detached || mine !== token) return;
    active?.remove();
    active = null;
    try {
      next.addTo(map);
    } catch {
      // The device could not draw it after all: relief map instead, never a broken page.
      webgl = false;
      try { next.remove(); } catch { /* half-made layer */ }
      next = await layerFor(L, "terrain", dark);
      if (detached || mine !== token) return;
      next.addTo(map);
    }
    active = next;
    (next as Leaflet.TileLayer).bringToBack?.();
  };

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
            void render();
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

  void render();

  // Follow the app's light / dark mode.
  const observer = new MutationObserver(() => {
    const next = isDark();
    if (next !== dark) {
      dark = next;
      void render();
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  const detach = () => {
    if (detached) return;
    detached = true;
    observer.disconnect();
    active?.remove();
    control?.remove();
  };
  // map.remove() fires "unload": stop following the theme for maps that are gone.
  map.once("unload", () => {
    detached = true;
    observer.disconnect();
  });
  return detach;
}
