/**
 * People markers for every map (dashboard radar, Radar team map): one shape and colour per
 * kind so field officers, guards and drivers are told apart at a glance, a pulsing ring for
 * people online now, and a hover summary card. Styles: `.rmap-pin*` / `.rmap-tip` in styles.css.
 */
export type MapPersonKind = "field_officer" | "guard" | "driver" | "staff";

export const MAP_KIND_LABEL: Record<MapPersonKind, string> = {
  field_officer: "Field officer",
  guard: "Guard",
  driver: "Driver",
  staff: "Office staff",
};

const GLYPH: Record<MapPersonKind, string> = {
  // Radio waves (field officer), shield (guard), steering wheel (driver) — lucide paths.
  field_officer:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>',
  guard:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.7 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.5 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/></svg>',
  staff:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/></svg>',
  driver:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="2"/><path d="M14 12h8"/><path d="M2 12h8"/><path d="m12 14 0 8"/></svg>',
};

/** divIcon html + size for a person marker. */
export function personPin(kind: MapPersonKind, opts: { online?: boolean; warn?: boolean } = {}) {
  const cls = [
    "rmap-pin",
    `rmap-pin-${kind}`,
    opts.online ? "is-online" : "",
    opts.warn ? "is-warn" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    className: "rmap-pin-wrap",
    html: `<span class="${cls}"><span class="rmap-pin-shape">${GLYPH[kind]}</span></span>`,
    iconSize: [34, 34] as [number, number],
    iconAnchor: [17, 17] as [number, number],
    tooltipAnchor: [0, -18] as [number, number],
  };
}

export type PersonSummary = {
  kind: MapPersonKind;
  name: string;
  code?: string | null;
  online?: boolean;
  status: string;
  rows: Array<[string, string | null | undefined]>;
};

/** Hover summary card. Built with textContent only — names/sites are never parsed as HTML. */
export function personTooltip(s: PersonSummary): HTMLElement {
  const root = document.createElement("div");
  root.className = "rmap-tip-card";
  const head = document.createElement("div");
  head.className = "rmap-tip-head";
  const badge = document.createElement("span");
  badge.className = `rmap-tip-kind rmap-tip-kind-${s.kind}`;
  badge.textContent = MAP_KIND_LABEL[s.kind];
  const status = document.createElement("span");
  status.className = `rmap-tip-status${s.online ? " is-online" : ""}`;
  status.textContent = s.status;
  head.append(badge, status);
  const name = document.createElement("div");
  name.className = "rmap-tip-name";
  name.textContent = s.name;
  root.append(head, name);
  if (s.code) {
    const code = document.createElement("div");
    code.className = "rmap-tip-code";
    code.textContent = `ID ${s.code}`;
    root.append(code);
  }
  const dl = document.createElement("dl");
  dl.className = "rmap-tip-rows";
  for (const [label, value] of s.rows) {
    if (value == null || value === "") continue;
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    dl.append(dt, dd);
  }
  root.append(dl);
  return root;
}

export const TOOLTIP_OPTS = {
  direction: "top" as const,
  className: "rmap-tip",
  opacity: 1,
  offset: [0, -16] as [number, number],
};

export function timeAgo(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(mins)) return null;
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  return h < 24
    ? `${h} h ${mins % 60} min ago`
    : new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
}

export function clockTime(iso: string | null | undefined): string | null {
  return iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;
}

type TipMarker = {
  bindTooltip: (content: HTMLElement, opts: typeof TOOLTIP_OPTS) => unknown;
  on: (ev: string, fn: () => void) => unknown;
  getTooltip: () =>
    | { options: { direction?: string; offset?: unknown }; update?: () => void }
    | undefined;
  getLatLng: () => unknown;
  _map?: { latLngToContainerPoint: (ll: unknown) => { y: number } } | null;
};

/** Hover card that opens below the marker when it sits near the top edge (never clipped). */
export function bindPersonTooltip(marker: TipMarker, tip: HTMLElement) {
  marker.bindTooltip(tip, { ...TOOLTIP_OPTS });
  marker.on("mouseover", () => {
    const t = marker.getTooltip();
    const map = marker._map;
    if (!t || !map) return;
    const dir = map.latLngToContainerPoint(marker.getLatLng()).y < 210 ? "bottom" : "top";
    if (t.options.direction !== dir) {
      t.options.direction = dir;
      t.options.offset = dir === "top" ? [0, -16] : [0, 16];
      t.update?.();
    }
  });
}
