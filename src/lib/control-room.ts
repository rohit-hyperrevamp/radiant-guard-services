import { supabase } from "@/integrations/supabase/client";
import { rankBySearch } from "@/lib/search-match";
import { validWorkCoordinates } from "@/lib/work-location";

/**
 * Control room: one full map of everybody on duty (`control_room_board`), who has not started
 * (`control_room_missing`) and the people list (`control_room_people`). The rules live here and are tested.
 */
export type ControlKind = "guard" | "field_officer" | "ops" | "staff" | "driver";
export const CONTROL_KIND_LABEL: Record<ControlKind, string> = {
  guard: "Guard",
  field_officer: "Field officer",
  ops: "Operations manager",
  staff: "Office staff",
  driver: "Driver",
};

export type BoardPerson = {
  id: string;
  name: string;
  code?: string;
  kind: ControlKind;
  role?: string;
  site?: string;
  mobile?: string;
  /** On duty now. false = duty ended today. */
  on: boolean;
  /** Day the duty began (a night duty may have begun yesterday). */
  date: string;
  in_at: string;
  out_at?: string;
  selfie?: string;
  lat?: number;
  lng?: number;
  seen_at?: string;
  /** Position sent by the phone during duty; false = the place where duty was started. */
  live?: boolean;
  late?: boolean;
  passed?: number;
  missed?: number;
  ringing?: number;
  visits?: number;
  at_client?: string;
};
export type MissingPerson = {
  id: string;
  name: string;
  code?: string;
  kind: ControlKind;
  role?: string;
  site?: string;
  mobile?: string;
  starts: string;
  source: "duty" | "office" | "usual";
  cannot_come?: string;
};
export type PeopleRow = {
  id: string;
  name: string;
  code?: string;
  kind: ControlKind;
  role?: string;
  site?: string;
  photo?: string;
  mobile?: string;
  in_at?: string;
  out_at?: string;
  starts?: string;
  cannot_come?: string;
  on_map?: boolean;
  state: "on" | "off" | "missing";
};
export type PeoplePage = {
  total: number;
  kinds: Record<"all" | "field_officer" | "guard" | "ops", number>;
  states: Record<"all" | "on" | "off" | "missing", number>;
  rows: PeopleRow[];
};

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as unknown as T;
}
export const fetchBoard = () => call<{ at: string; rows: BoardPerson[] }>("control_room_board");
export const fetchMissing = () => call<MissingPerson[]>("control_room_missing");
export const fetchPeople = (kind: string, status: string, search: string, page: number) =>
  call<PeoplePage>("control_room_people", { _kind: kind, _status: status, _search: search, _page: page });

/**
 * Opens on the full map with the short menu? Only an Access Control row decides (Radar › Control room).
 * Super Admin passes every switch, so it never counts for them: they keep their own dashboard.
 */
export function isControlRoomHome(p: {
  isSuperAdmin: boolean;
  isFieldOfficer: boolean;
  isGuard: boolean;
  can: (module: string) => boolean;
  canExplicit: (module: string, sub: string) => boolean;
}): boolean {
  return !p.isSuperAdmin && !p.isFieldOfficer && !p.isGuard && p.can("field_sense") && p.canExplicit("field_sense", "control_room");
}

export type ControlFilter = "all" | "guard" | "field_officer" | "others" | "missing" | "checks";
const inKind = (f: ControlFilter, k: ControlKind) =>
  f === "guard" || f === "field_officer" ? k === f : f === "others" ? k !== "guard" && k !== "field_officer" : true;

export function boardCounts(rows: BoardPerson[], missing: MissingPerson[]) {
  const on = rows.filter((r) => r.on);
  return {
    all: on.length,
    guard: on.filter((r) => r.kind === "guard").length,
    field_officer: on.filter((r) => r.kind === "field_officer").length,
    others: on.filter((r) => inKind("others", r.kind)).length,
    missing: missing.length,
    late: on.filter((r) => r.late).length,
    checks: on.reduce((n, r) => n + (r.missed ?? 0), 0),
  };
}

/**
 * Who shows for a tile and a search. Everyone on duty by default; people who ended duty appear only when
 * searched for, so the map stays "now". The "Not started" tile adds those who came late.
 */
export function boardView(rows: BoardPerson[], missing: MissingPerson[], filter: ControlFilter, query: string) {
  const q = query.trim();
  const fields = (p: { name: string; code?: string; role?: string; site?: string; mobile?: string }) => [p.code, p.name, p.mobile, p.site, p.role];
  const shown = rows.filter(
    (r) =>
      (r.on || (!!q && filter === "all")) &&
      (filter === "missing" ? r.late : filter === "checks" ? (r.missed ?? 0) > 0 : inKind(filter, r.kind)),
  );
  const gone = filter === "missing" || (filter === "all" && q) ? missing : [];
  // Searching: the best match first, people on duty before those who ended.
  if (q) return { people: rankBySearch(shown, q, fields, (r) => (r.on ? 0 : 1)), missing: rankBySearch(gone, q, fields) };
  const people = shown.sort((a, b) => Number(b.on) - Number(a.on) || (filter === "checks" ? (b.missed ?? 0) - (a.missed ?? 0) : 0));
  return { people, missing: gone };
}

export type Cluster<T> = { key: string; lat: number; lng: number; members: T[] };

/** Web Mercator pixels at a zoom level (the same picture Leaflet draws). */
export function project(lat: number, lng: number, zoom: number): [number, number] {
  const size = 256 * 2 ** zoom;
  const s = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return [((lng + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}

/** People closer than `radius` pixels at this zoom become one circle with a number. */
export function clusterPeople<T extends { id: string; lat?: number | null; lng?: number | null }>(
  people: T[],
  zoom: number,
  radius = 46,
): Cluster<T>[] {
  const cells = new Map<string, Array<{ x: number; y: number; c: Cluster<T> }>>();
  const out: Cluster<T>[] = [];
  const sorted = people
    .filter((p) => validWorkCoordinates(p.lat ?? null, p.lng ?? null))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const p of sorted) {
    const [x, y] = project(p.lat!, p.lng!, zoom);
    const cx = Math.floor(x / radius);
    const cy = Math.floor(y / radius);
    let best: { c: Cluster<T>; d: number } | null = null;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const s of cells.get(`${cx + i}:${cy + j}`) ?? []) {
          const d = Math.hypot(s.x - x, s.y - y);
          if (d <= radius && (!best || d < best.d)) best = { c: s.c, d };
        }
    if (best) {
      best.c.members.push(p);
      continue;
    }
    const c = { key: p.id, lat: p.lat!, lng: p.lng!, members: [p] };
    out.push(c);
    const cell = `${cx}:${cy}`;
    cells.set(cell, [...(cells.get(cell) ?? []), { x, y, c }]);
  }
  return out;
}

/** Same spot for every member (one site): zooming in can never take them apart, so the list opens instead. */
export function isOneSpot(members: Array<{ lat?: number | null; lng?: number | null }>): boolean {
  const lat = members.map((m) => m.lat ?? 0);
  const lng = members.map((m) => m.lng ?? 0);
  return Math.max(...lat) - Math.min(...lat) < 0.0002 && Math.max(...lng) - Math.min(...lng) < 0.0002;
}

/** Where the hover card goes: the side of the pin with more room, kept inside the map; the second card where it fits. */
export function hoverPlace({ x, y, width, height, group }: { x: number; y: number; width: number; height: number; group: boolean }) {
  const below = group ? height - y > y : y < 300;
  const left = Math.max(8, Math.min(x - 135, width - 278));
  return { below, left, maxHeight: Math.max(160, Math.min(360, (below ? height - y : y) - 34)), cardRight: left + 270 + 286 <= width };
}

/** "04:30" from the server as "4:30 am". */
export function startLabel(hhmm: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? "");
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}

/** The phone has been quiet for longer than it should (guards send every 3 minutes, others more often). */
export function isQuiet(p: Pick<BoardPerson, "live" | "seen_at" | "kind">, now = Date.now()): boolean {
  if (!p.live || !p.seen_at) return false;
  return now - new Date(p.seen_at).getTime() > (p.kind === "guard" ? 20 : 10) * 60_000;
}
