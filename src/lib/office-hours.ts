/**
 * Office hours (owner 21-Dec): office staff start 9:30 AM, are late after 9:35 (5-minute grace) and end at
 * 6:00 PM — per role in Attendance Location Rules (`shift_start` / `late_after` / `shift_end`). Before the end
 * a "duty ends in N min" strip, at the end "Continue (overtime) or End duty"; logging out earlier is
 * recorded as left early, time after the end is overtime. Times are India wall clock ("HH:MM").
 */
const IST_MS = 330 * 60_000;
const HOUR = 3_600_000;
export const END_SOON_MINUTES = 10;
export const OVERTIME_ASK_AGAIN_MS = HOUR;

/** Epoch ms of "HH:MM" India time on the same India day as `nowMs`. */
export function istTodayAt(nowMs: number, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  const ist = new Date(nowMs + IST_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), h, m) - IST_MS;
}

/** Minutes until the office end time today (negative once it has passed). */
export function minutesToEnd(nowMs: number, end: string): number {
  return (istTodayAt(nowMs, end) - nowMs) / 60_000;
}

/** "soon" = within 10 minutes before the end; "over" = end reached; else "before". */
export function endPhase(
  nowMs: number,
  end: string | null | undefined,
): "before" | "soon" | "over" {
  if (!end) return "before";
  const m = minutesToEnd(nowMs, end);
  if (m <= 0) return "over";
  return m <= END_SOON_MINUTES ? "soon" : "before";
}

/**
 * Whether to show "Your duty time is over — Continue or End duty?": once the end time is reached while
 * logged in, and again every hour after the person chose Continue.
 */
export function endPromptDue(
  nowMs: number,
  end: string | null | undefined,
  loggedIn: boolean,
  continuedAt?: number | null,
): boolean {
  if (!end || !loggedIn) return false;
  const endMs = istTodayAt(nowMs, end);
  if (nowMs < endMs) return false;
  if (continuedAt && continuedAt >= endMs) return nowMs >= continuedAt + OVERTIME_ASK_AGAIN_MS;
  return true;
}

/** Overtime = time worked after the office end time (never before the log-in). */
export function officeOvertimeMs(
  checkInAt: string | null | undefined,
  checkOutAt: string | null | undefined,
  nowMs: number,
  end: string | null | undefined,
): number {
  if (!checkInAt || !end) return 0;
  const inMs = Date.parse(checkInAt);
  if (!Number.isFinite(inMs)) return 0;
  const stop = checkOutAt ? Date.parse(checkOutAt) : nowMs;
  const from = Math.max(inMs, istTodayAt(inMs, end));
  return Math.max(0, stop - from);
}

/** Logging out before the end time: how long is left and the warning to show (null once the end has passed). */
export function earlyLeaveWarning(
  nowMs: number,
  end: string | null | undefined,
  endLabel: string,
): { minutesLeft: number; title: string; description: string } | null {
  if (!end) return null;
  const left = Math.ceil(minutesToEnd(nowMs, end));
  if (left <= 0) return null;
  const h = Math.floor(left / 60);
  const m = left % 60;
  const span = h ? `${h}h ${m}m` : `${m} min`;
  return {
    minutesLeft: left,
    title: "Your duty is not over yet",
    description: `Office time ends at ${endLabel} (${span} left). If you end duty now it is recorded as leaving early.`,
  };
}
