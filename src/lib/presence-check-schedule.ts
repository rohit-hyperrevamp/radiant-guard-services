/**
 * Random presence-check times. The database picks the real times at log in
 * (`presence_check_pick_times` in 20261212232000_presence_checks_geofence_logout.sql);
 * this is the same maths, kept in step and unit-tested here.
 *
 * Inside [start + gap, end − gap] the window is cut into `count` equal slots and one time
 * is drawn uniformly in each slot, keeping a 15% margin at both slot edges — so checks
 * are spread across the shift, never bunch together (≥ 30% of a slot apart) and never
 * fall within `gap` minutes of log in or shift end.
 */
export const PRESENCE_SLOT_MARGIN = 0.15;

/** Window event fired by the push listener so an open app shows the presence alert at once. */
export const PRESENCE_EVENT = "radiant:presence-check";

/** Link of a tapped alert (`…?presence=<id>`): the camera opens by itself for that check, once. */
let openedCheck: string | null = null;
export const presenceIdOf = (link: string | null | undefined): string | null =>
  /[?&]presence=([0-9a-f-]{36})/i.exec(link ?? "")?.[1] ?? null;
export function markPresenceOpened(link: string | null | undefined): boolean {
  const id = presenceIdOf(link);
  if (id) openedCheck = id;
  return !!id;
}
export function takePresenceOpened(id: string): boolean {
  if (openedCheck !== id) return false;
  openedCheck = null;
  return true;
}

export const MAX_CHECKS_PER_DUTY = 6;

/**
 * Staying on after the duty hours: one check at a random moment of each stretch, at the pace of the duty itself
 * (never closer than 1 hour or further than 3). Same maths as `_presence_checks_plan_overtime` in the database.
 */
export function overtimeStretchMinutes(dutyHours: number, checksPerDuty: number): number {
  if (!(checksPerDuty >= 1)) return 0;
  return Math.min(180, Math.max(60, Math.round((dutyHours * 60) / checksPerDuty)));
}

export function pickPresenceCheckTimes(
  startMs: number,
  endMs: number,
  count: number,
  gapMinutes: number,
  rand: () => number = Math.random,
): number[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !(count >= 1)) return [];
  const n = Math.floor(count);
  const gap = Math.max(0, gapMinutes || 0) * 60_000;
  const lo = startMs + gap;
  const hi = endMs - gap;
  if (hi - lo < 60_000 * n) return []; // shift too short for this many checks
  const slot = (hi - lo) / n;
  const margin = slot * PRESENCE_SLOT_MARGIN;
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const r = Math.min(Math.max(rand(), 0), 1);
    out.push(lo + i * slot + margin + r * (slot - 2 * margin));
  }
  return out;
}

export type PresenceCheckSettings = {
  enabled: boolean;
  checks_per_shift: number;
  min_gap_minutes: number;
  response_window_minutes: number;
  reminder_interval_minutes: number;
  max_reminders: number;
};

export const DEFAULT_PRESENCE_SETTINGS: PresenceCheckSettings = {
  enabled: false,
  checks_per_shift: 2,
  min_gap_minutes: 60,
  response_window_minutes: 15,
  reminder_interval_minutes: 15,
  max_reminders: 2,
};

/** Minutes from the first alert until an unanswered check counts as missed (matches presence_checks_tick). */
export function minutesUntilMissed(
  s: Pick<
    PresenceCheckSettings,
    "max_reminders" | "reminder_interval_minutes" | "response_window_minutes"
  >,
): number {
  return s.max_reminders * s.reminder_interval_minutes + s.response_window_minutes;
}

/** Validation shared by the settings form (same limits as the table CHECKs). */
export function presenceSettingsError(s: PresenceCheckSettings): string | null {
  const within = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!within(s.checks_per_shift, 0, MAX_CHECKS_PER_DUTY)) return "Checks in a duty must be 0 to 6.";
  if (!within(s.min_gap_minutes, 0, 360))
    return "Gap from start / end of duty must be 0 to 360 minutes.";
  if (!within(s.response_window_minutes, 5, 120)) return "Time to answer must be 5 to 120 minutes.";
  if (!within(s.reminder_interval_minutes, 5, 120))
    return "Reminder interval must be 5 to 120 minutes.";
  if (!within(s.max_reminders, 0, 5)) return "Reminders must be 0 to 5.";
  return null;
}
