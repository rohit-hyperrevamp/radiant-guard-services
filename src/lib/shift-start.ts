import { supabase } from "@/integrations/supabase/client";
import { overtimeDaysForShift } from "@/lib/shift-hours";
import { dutyText, type DutyKey, type DutyLang } from "@/lib/duty-words";

/**
 * Shift start + celebrations (owner 16-Dec). Start time comes from the server (`my_shift_start_today`:
 * today's duty assignment, else the person's usual log-in time). Pure helpers below are tested.
 */
export type MyShiftStart = {
  start: string | null; end?: string | null; late_after?: string | null; source?: "duty" | "usual" | "office"; unit_id?: string | null; unit_name?: string | null;
  cant_come?: boolean; cant_come_outcome?: "working" | "leave" | "absent" | null;
};
export type AbsenceRow = {
  id: string; notice_date: string; reason: string; note: string | null; status: "open" | "handled"; outcome: "working" | "leave" | "absent" | null;
  created_at: string; candidate_id: string; person: string | null; person_code: string | null; mobile: string | null;
  unit_id: string | null; unit_code: string | null; unit_name: string | null;
};

export const MY_SHIFT_START_KEY = ["my-shift-start"] as const;
export const ABSENCES_KEY = ["shift-absences"] as const;

export const CANT_COME_REASONS = ["Not feeling well", "Family emergency", "Personal work", "Travel / no transport", "Other"];

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
};
export const fetchMyShiftStart = () => rpc<MyShiftStart | null>("my_shift_start_today");
/** Sends the notice, then returns the names of the people it really reached (null = could not check). */
export const sendCantCome = async (reason: string, note?: string): Promise<string[] | null> => {
  await rpc<void>("my_shift_cant_come", { _reason: reason, _note: note ?? null });
  return rpc<string[]>("my_absence_told").catch(() => null);
};
/** What the employee reads after sending: the names, or honestly that nobody could be told. */
export function absenceToldText(names: string[] | null, lang: DutyLang = "en"): string {
  if (!names) return dutyText(lang, "sentToOfficer");
  return names.length ? dutyText(lang, "absenceTold", { names: names.join(", ") }) : dutyText(lang, "absenceNobodyTold");
}
export const fetchAbsences = () => rpc<AbsenceRow[]>("shift_absences_for_me");
export const handleAbsence = (id: string, outcome: "working" | "leave" | "absent") => rpc<void>("shift_absence_handle", { _id: id, _outcome: outcome });

/** Minutes from now (IST wall clock) to today's "HH:MM" start; negative once it has passed. */
export function minutesToStart(nowMs: number, start: string): number {
  const ist = new Date(nowMs + 330 * 60_000);
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes() + ist.getUTCSeconds() / 60;
  const [h, m] = start.split(":").map(Number);
  return h * 60 + m - nowMin;
}

/** soon = within 15 minutes before start; now = from start up to 3 hours after; else idle. */
export function shiftPhase(nowMs: number, start: string | null | undefined): "idle" | "soon" | "now" {
  if (!start) return "idle";
  const mins = minutesToStart(nowMs, start);
  if (mins > 0 && mins <= 15) return "soon";
  if (mins <= 0 && mins >= -180) return "now";
  return "idle";
}

const CHEERS: DutyKey[] = ["cheer1", "cheer2", "cheer3", "cheer4"];
export function loginCelebration(firstName: string, nowMs: number, lang: DutyLang = "en"): { title: string; line: string; icon: "sun" | "moon" } {
  const h = new Date(nowMs + 330 * 60_000).getUTCHours();
  const who = firstName ? `, ${firstName}` : "";
  const greet: DutyKey = h < 12 ? "goodMorning" : h < 17 ? "goodAfternoon" : "goodEvening";
  const cheer = CHEERS[Math.abs(Math.floor(nowMs / 60_000)) % CHEERS.length];
  return { title: `${dutyText(lang, greet)}${who}!`, line: dutyText(lang, cheer), icon: h < 17 ? "sun" : "moon" };
}

/**
 * Log-out summary: same day rule as the database (full shift = 1 duty P, the time after it as OT
 * duties to the nearest half (`overtimeDaysForShift`); half or more = HD; less = A). The line grows with overtime.
 */
export function logoutCelebration(firstName: string, workedMs: number, shiftHours: number, lang: DutyLang = "en", /** A guard: time after the duty is not OT. */ noOvertime = false): {
  title: string; line: string; duties: number; otDuties: number; code: "P" | "HD" | "A"; celebrate: boolean; overtimeMs: number;
} {
  const shift = (shiftHours > 0 ? shiftHours : 8) * 3_600_000;
  const who = firstName ? `, ${firstName}` : "";
  if (workedMs < shift) {
    const code = workedMs >= shift / 2 ? "HD" : "A";
    return { title: `${dutyText(lang, "seeYouTomorrow")}${who}`, line: dutyText(lang, code === "HD" ? "halfDayLine" : "shortDutyLine"), duties: code === "HD" ? 0.5 : 0, otDuties: 0, code, celebrate: false, overtimeMs: 0 };
  }
  const ot = noOvertime ? 0 : workedMs - shift;
  const otDuties = noOvertime ? 0 : overtimeDaysForShift(workedMs / 3_600_000, shift / 3_600_000);
  const duties = 1 + otDuties;
  const otH = ot / 3_600_000;
  const line =
    otDuties >= 1 ? dutyText(lang, "doubleDutyLine", { duties })
    : otDuties > 0 ? dutyText(lang, "extraDutyLine", { duties: otDuties })
    : otH >= 1 ? dutyText(lang, "extraHoursLine", { hours: Math.floor(otH) })
    : dutyText(lang, "dutyCompleteLine");
  return { title: `${dutyText(lang, "congratulations")}${who}!`, line, duties, otDuties, code: "P", celebrate: true, overtimeMs: ot };
}

/* ---- celebration bus: the punch hook announces, the companion shows the full screen ---- */
export type CelebrationDetail =
  | { kind: "in"; firstName: string; checkInAt: string; location: string; shiftHours: number; /** Office staff: fixed office end time ("HH:MM"). */ officeEnd?: string | null }
  | { kind: "out"; firstName: string; checkInAt: string | null; checkOutAt: string; workedMs: number; shiftHours: number; location: string | null; noOvertime?: boolean };
const EVENT = "radiant:punch-celebrate";
let listeners = 0;
/** Returns false when no celebration screen is mounted (caller falls back to its toast). */
export function announceCelebration(detail: CelebrationDetail): boolean {
  if (typeof window === "undefined" || listeners === 0) return false;
  window.dispatchEvent(new CustomEvent(EVENT, { detail }));
  return true;
}
export function onCelebration(fn: (d: CelebrationDetail) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<CelebrationDetail>).detail);
  window.addEventListener(EVENT, h);
  listeners += 1;
  return () => {
    window.removeEventListener(EVENT, h);
    listeners -= 1;
  };
}
