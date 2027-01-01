import { supabase } from "@/integrations/supabase/client";

/** Temporary guards: the days they may use the app (chosen by the field officer, accepted by Recruitment). */
export const TEMPORARY_PERIODS = [
  { days: 1, label: "1 day" }, { days: 2, label: "2 days" }, { days: 3, label: "3 days" },
  { days: 7, label: "1 week" }, { days: 14, label: "2 weeks" }, { days: 30, label: "1 month" },
] as const;
export const MAX_TEMPORARY_DAYS = 92;

/** A plain date (YYYY-MM-DD) some days later. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
/** The last day is part of the period: 1 day from today ends today. */
export const lastDay = (start: string, days: number) => addDays(start, days - 1);

type Details = { hire_kind?: string; temporary?: { days?: number; starts_on?: string; ends_on?: string } } | null | undefined;
/** A temporary guard still waiting for (or sent back by) Recruitment: no TEMP ID yet. */
export function temporaryRequest(c: { employee_code?: unknown; onboarding_details?: unknown }): { days: number; startsOn: string; endsOn: string } | null {
  const d = c.onboarding_details as Details;
  const t = d?.temporary;
  if (d?.hire_kind !== "temporary" || c.employee_code || !t?.days || !t.starts_on || !t.ends_on) return null;
  return { days: t.days, startsOn: t.starts_on, endsOn: t.ends_on };
}

export type TemporaryAccess = { starts_on: string; ends_on: string; stopped_at: string | null };
export function accessState(a: TemporaryAccess | null, today: string): { state: "none" | "stopped" | "over" | "upcoming" | "on"; daysLeft: number } {
  if (!a) return { state: "none", daysLeft: 0 };
  if (a.stopped_at) return { state: "stopped", daysLeft: 0 };
  if (today > a.ends_on) return { state: "over", daysLeft: 0 };
  const daysLeft = Math.round((Date.parse(a.ends_on) - Date.parse(today)) / 86_400_000) + 1;
  return { state: today < a.starts_on ? "upcoming" : "on", daysLeft };
}

export type TemporaryDuty = {
  employee_code: string; full_name: string; starts_on: string | null; ends_on: string | null;
  state: "on" | "upcoming" | "last_night" | "ended"; days_left: number | null;
  site: string | null; address: string | null; role: string | null; shift_hours: number | null;
  lat?: number | null; lng?: number | null; /** "20:00", from the control room's request. */ start_time?: string | null; end_time?: string | null;
  officer: { name: string; mobile: string | null } | null;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export async function fetchMyTemporaryDuty(): Promise<TemporaryDuty | null> {
  const { data, error } = await db.rpc("my_temporary_duty");
  if (error) throw error;
  return data ?? null;
}
export async function fetchTemporaryAccess(candidateId: string): Promise<{ access: TemporaryAccess | null; canSet: boolean }> {
  const [row, can] = await Promise.all([
    db.from("temporary_access").select("starts_on,ends_on,stopped_at").eq("candidate_id", candidateId).maybeSingle(),
    db.rpc("current_user_can_set_temporary_access"),
  ]);
  if (row.error) throw row.error;
  return { access: row.data ?? null, canSet: can.data === true };
}
/** A new last day (also opens the app again), or null to stop the app now. Attendance and pay are never touched. */
export async function setTemporaryAccess(candidateId: string, endsOn: string | null): Promise<void> {
  const { error } = await db.rpc("temporary_access_set", { _candidate: candidateId, _ends_on: endsOn });
  if (error) throw error;
}
