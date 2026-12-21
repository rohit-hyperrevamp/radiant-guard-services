import { supabase } from "@/integrations/supabase/client";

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
export const sendCantCome = (reason: string, note?: string) => rpc<void>("my_shift_cant_come", { _reason: reason, _note: note ?? null });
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

const MORNING = [
  "Every shift you do keeps someone safe. Have a great day!",
  "Stay alert, stay proud — you are the first line of trust.",
  "A great day starts with you showing up. Well done!",
  "Your discipline is your strength. Make today count.",
];
export function loginCelebration(firstName: string, nowMs: number, seed = nowMs): { title: string; line: string; icon: "sun" | "moon" } {
  const h = new Date(nowMs + 330 * 60_000).getUTCHours();
  const who = firstName ? `, ${firstName}` : "";
  const [greet, icon] = h < 12 ? ["Good morning", "sun"] : h < 17 ? ["Good afternoon", "sun"] : ["Good evening", "moon"];
  return { title: `${greet}${who}!`, line: MORNING[Math.abs(Math.floor(seed / 60_000)) % MORNING.length], icon: icon as "sun" | "moon" };
}

/**
 * Log-out summary: same day rule as the database (full shift = 1 duty P, every further half shift = +0.5 OT
 * duty; half or more = HD; less = A). The line grows with overtime.
 */
export function logoutCelebration(firstName: string, workedMs: number, shiftHours: number): {
  title: string; line: string; duties: number; otDuties: number; code: "P" | "HD" | "A"; celebrate: boolean; overtimeMs: number;
} {
  const shift = (shiftHours > 0 ? shiftHours : 8) * 3_600_000;
  const who = firstName ? `, ${firstName}` : "";
  if (workedMs < shift) {
    const code = workedMs >= shift / 2 ? "HD" : "A";
    return { title: `See you tomorrow${who}`, line: code === "HD" ? "Today counts as a half day. Rest well and come back strong." : "Today's duty was short. Talk to your field officer if something is wrong.", duties: code === "HD" ? 0.5 : 0, otDuties: 0, code, celebrate: false, overtimeMs: 0 };
  }
  const ot = workedMs - shift;
  const otDuties = Math.floor(ot / (shift / 2)) * 0.5;
  const duties = 1 + otDuties;
  const otH = ot / 3_600_000;
  const line =
    otDuties >= 1 ? `Double duty today — you are a champion! ${duties} duties done. 🏆`
    : otDuties > 0 ? `You went the extra mile — +${otDuties} duty overtime. Superstar! 🌟`
    : otH >= 1 ? `Extra ${Math.floor(otH)}h on top of your duty — thank you for going beyond! 💪`
    : "Duty complete. Great job — keep it up! 👏";
  return { title: `Congratulations${who}!`, line, duties, otDuties, code: "P", celebrate: true, overtimeMs: ot };
}

/* ---- celebration bus: the punch hook announces, the companion shows the full screen ---- */
export type CelebrationDetail =
  | { kind: "in"; firstName: string; checkInAt: string; location: string; shiftHours: number }
  | { kind: "out"; firstName: string; checkInAt: string | null; checkOutAt: string; workedMs: number; shiftHours: number; location: string | null };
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
