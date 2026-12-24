/**
 * One live status per field officer for the Radar overview, derived only from saved data:
 * today's attendance punch, field visits, an open visit plan / acknowledged request and the
 * last location fix. Pure so the overview, the officer page and tests all agree.
 */
export type RadarStatusKey = "on_visit" | "travelling" | "checked_in" | "idle" | "off_duty";

export type RadarStatus = { key: RadarStatusKey; label: string; detail: string };

export const RADAR_STATUS_LABEL: Record<RadarStatusKey, string> = {
  on_visit: "On a visit",
  travelling: "Travelling",
  checked_in: "On duty",
  idle: "Idle",
  off_duty: "Off duty",
};

export const RADAR_STATUS_ORDER: RadarStatusKey[] = [
  "on_visit",
  "travelling",
  "checked_in",
  "idle",
  "off_duty",
];

/** No location update, visit or log-in for this long while on duty = Idle. */
export const RADAR_IDLE_AFTER_MS = 60 * 60_000;

export type RadarStatusInput = {
  isToday: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  lastSeenAt: string | null;
  visits: Array<{
    check_in_at: string | null;
    check_out_at: string | null;
    siteName?: string | null;
  }>;
  /** Site name of an open "I want to meet" plan (or acknowledged request) not yet checked in. */
  travellingTo: string | null | false;
  now?: number;
};

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);

export function clockIST(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function durationLabel(
  fromIso: string | null | undefined,
  toIso: string | null | undefined,
  now = Date.now(),
): string {
  const a = ms(fromIso);
  if (!Number.isFinite(a)) return "—";
  const b = toIso ? ms(toIso) : now;
  if (!Number.isFinite(b)) return "—";
  const mins = Math.max(0, Math.round((b - a) / 60_000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

export function agoLabel(iso: string | null | undefined, now = Date.now()): string {
  const t = ms(iso);
  if (!Number.isFinite(t)) return "Not recorded";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** The most recent moment we know the officer did something (log-in, location fix, visit). */
export function lastActivityAt(
  input: Pick<RadarStatusInput, "checkInAt" | "lastSeenAt" | "visits">,
): string | null {
  let best: string | null = null;
  const take = (iso: string | null | undefined) => {
    if (!iso || !Number.isFinite(ms(iso))) return;
    if (!best || ms(iso) > ms(best)) best = iso;
  };
  take(input.checkInAt);
  take(input.lastSeenAt);
  for (const v of input.visits) {
    take(v.check_in_at);
    take(v.check_out_at);
  }
  return best;
}

export function deriveRadarStatus(input: RadarStatusInput): RadarStatus {
  const now = input.now ?? Date.now();
  const open = input.visits.find((v) => v.check_in_at && !v.check_out_at) ?? null;
  const mk = (key: RadarStatusKey, detail: string): RadarStatus => ({
    key,
    label: RADAR_STATUS_LABEL[key],
    detail,
  });

  if (!input.isToday) {
    if (!input.checkInAt) return mk("off_duty", "Did not start duty");
    if (!input.checkOutAt)
      return mk("off_duty", `Started duty ${clockIST(input.checkInAt)} · not ended`);
    return mk("off_duty", `Worked ${clockIST(input.checkInAt)} – ${clockIST(input.checkOutAt)}`);
  }
  if (open && !input.checkOutAt) {
    return mk(
      "on_visit",
      `At ${open.siteName || "a client site"} since ${clockIST(open.check_in_at)}`,
    );
  }
  if (!input.checkInAt) return mk("off_duty", "Duty not started today");
  if (input.checkOutAt) return mk("off_duty", `Ended duty at ${clockIST(input.checkOutAt)}`);
  if (input.travellingTo !== null && input.travellingTo !== false) {
    return mk("travelling", `Going to ${input.travellingTo || "a client site"}`);
  }
  const last = lastActivityAt(input);
  if (last && now - ms(last) > RADAR_IDLE_AFTER_MS)
    return mk("idle", `No update since ${clockIST(last)}`);
  const done = input.visits.filter((v) => v.check_out_at).length;
  return mk(
    "checked_in",
    done
      ? `${done} visit${done === 1 ? "" : "s"} done · between visits`
      : `Started duty at ${clockIST(input.checkInAt)}`,
  );
}
