/**
 * Pure helpers for the self-attendance work day: greeting, live timer, overtime and the
 * "Are you still working?" schedule. Times are shown in India Standard Time whatever the
 * device zone; elapsed time always comes from the saved punch (server record), so closing
 * the browser never stops the timer.
 */

import { dutyText, type DutyLang } from "@/lib/duty-words";

const IST_OFFSET_MS = 330 * 60_000;
const HOUR_MS = 3_600_000;

/** Ask again this long after "Yes, I'm still working". */
export const STILL_WORKING_REPEAT_MS = HOUR_MS;
/** A guard cannot continue on his own (owner 28-Dec): a closed "your duty time is over" comes back after this. */
export const GUARD_REMIND_MS = 10 * 60_000;

function istDate(at: Date | number): Date {
  return new Date((typeof at === "number" ? at : at.getTime()) + IST_OFFSET_MS);
}

export type Greeting = "Good morning" | "Good afternoon" | "Good evening";

/** Morning before 12:00, afternoon until 17:00, evening after (IST). */
export function greetingFor(at: Date | number): Greeting {
  const h = istDate(at).getUTCHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "9:03 AM" in IST. */
export function istTimeLabel(at: Date | number | string): string {
  const d = istDate(typeof at === "string" ? new Date(at).getTime() : at);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "Friday 12 Dec" in IST. */
export function istDayLabel(at: Date | number): string {
  const d = istDate(at);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** First word of a name in Title Case ("RAHUL KUMAR" -> "Rahul"). */
export function firstNameOf(fullName: string | null | undefined): string {
  const word = (fullName ?? "").trim().split(/\s+/)[0] ?? "";
  if (!word) return "";
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** Milliseconds worked: check-out (or now while on duty) minus check-in; never negative. */
export function workedMs(checkInAt: string | null | undefined, checkOutAt: string | null | undefined, nowMs: number): number {
  if (!checkInAt) return 0;
  const start = new Date(checkInAt).getTime();
  const end = checkOutAt ? new Date(checkOutAt).getTime() : nowMs;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

/** Time beyond the shift length (8h office staff, 8h/12h guards). */
export function overtimeMs(worked: number, shiftHours: number): number {
  const shift = shiftHours > 0 ? shiftHours : 8;
  return Math.max(0, worked - shift * HOUR_MS);
}

/** "08:12:05" — hours keep counting past 24. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** "8h 12m", "1h 05m", "45m" — "8 घं 12 मि" in Hindi. */
export function formatHoursMinutes(ms: number, lang: DutyLang = "en"): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (lang === "hi") return h ? `${h} घं ${String(m).padStart(2, "0")} मि` : `${m} मि`;
  if (!h) return `${m}m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/** Hours as "8h 12m" from a decimal number of hours (server values). */
export function formatDecimalHours(hours: number | string | null | undefined): string {
  const n = Number(hours);
  if (hours == null || !Number.isFinite(n)) return "—";
  return formatHoursMinutes(Math.round(n * 60) * 60_000);
}

/** Persisted answers to "Are you still working?" for one person's work day. */
export type StillWorkingState = {
  /** Last time the prompt was shown. */
  askedAt?: number;
  /** Last time the person answered "Yes, I'm still working". */
  continuedAt?: number;
};

/**
 * When the next "Are you still working?" prompt is due: when the shift length is reached,
 * then one hour after each "Yes". Null when no prompt applies (not logged in / logged out).
 */
export function nextStillWorkingAt(
  punch: { check_in_at: string | null; check_out_at: string | null } | null | undefined,
  shiftHours: number,
  state: StillWorkingState | null | undefined,
  repeatMs: number = STILL_WORKING_REPEAT_MS,
): number | null {
  if (!punch?.check_in_at || punch.check_out_at) return null;
  const start = new Date(punch.check_in_at).getTime();
  if (!Number.isFinite(start)) return null;
  const shiftEnd = start + (shiftHours > 0 ? shiftHours : 8) * HOUR_MS;
  if (state?.continuedAt && state.continuedAt >= start) {
    return Math.max(shiftEnd, state.continuedAt + repeatMs);
  }
  return shiftEnd;
}

export function isStillWorkingDue(
  punch: { check_in_at: string | null; check_out_at: string | null } | null | undefined,
  shiftHours: number,
  state: StillWorkingState | null | undefined,
  nowMs: number,
  repeatMs: number = STILL_WORKING_REPEAT_MS,
): boolean {
  const due = nextStillWorkingAt(punch, shiftHours, state, repeatMs);
  return due != null && nowMs >= due;
}

/**
 * Whether to greet on opening the portal: the person self-attends, it is their work day,
 * they have not logged in for work yet today and did not close the greeting this session.
 */
export function shouldGreet(opts: {
  eligible: boolean;
  workday: boolean;
  punchState: "idle" | "in" | "done" | "loading";
  dismissed: boolean;
}): boolean {
  return opts.eligible && opts.workday && opts.punchState === "idle" && !opts.dismissed;
}

/** Storage key for the still-working answers: one per person per work day (punch date). */
export function stillWorkingKey(candidateId: string, punchDate: string): string {
  return `radiant.workday.still-working.${candidateId}.${punchDate}`;
}

/** Session key: greeting closed today (shown again when the portal is opened afresh). */
export function greetingDismissedKey(candidateId: string, isoDate: string): string {
  return `radiant.workday.greeting-closed.${candidateId}.${isoDate}`;
}

export function readStillWorking(key: string): StillWorkingState {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as StillWorkingState) : {};
    return { askedAt: Number(v.askedAt) || undefined, continuedAt: Number(v.continuedAt) || undefined };
  } catch {
    return {};
  }
}

export function writeStillWorking(key: string, state: StillWorkingState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    /* storage full / private mode: prompts may repeat, nothing else breaks */
  }
}

/** Thank-you line after logging out. */
export function logoutSummary(firstName: string, worked: number, overtime: number, lang: DutyLang = "en"): { title: string; description: string } {
  const who = firstName ? `, ${firstName}` : "";
  return {
    title: `${dutyText(lang, "thankYouTitle")}${who}!`,
    description: dutyText(lang, overtime >= 60_000 ? "workedLineOt" : "workedLine", {
      time: formatHoursMinutes(worked, lang),
      overtime: formatHoursMinutes(overtime, lang),
    }),
  };
}

/**
 * Logging out before the shift is complete (owner 16-Dec): tell the person how many minutes are left and
 * what the day becomes if they still log out — same rule as the database (`sync_self_punch_to_attendance_entry`):
 * full shift = P, half or more = HD, less = A. Null once the shift is complete.
 */
export function earlyLogoutWarning(worked: number, shiftHours: number, lang: DutyLang = "en"): { remainingMinutes: number; code: "HD" | "A"; title: string; description: string } | null {
  const shift = (shiftHours > 0 ? shiftHours : 8) * HOUR_MS;
  if (worked >= shift) return null;
  const remainingMinutes = Math.max(1, Math.ceil((shift - worked) / 60_000));
  const code = worked >= shift / 2 ? "HD" : "A";
  const left = formatHoursMinutes(remainingMinutes * 60_000, lang);
  return {
    remainingMinutes,
    code,
    title: dutyText(lang, "notCompleteTitle"),
    description: dutyText(lang, code === "HD" ? "notCompleteHalf" : "notCompleteAbsent", { left, hours: shiftHours || 8 }),
  };
}
