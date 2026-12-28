import { supabase } from "@/integrations/supabase/client";
import { dutyText, type DutyLang } from "@/lib/duty-words";

/**
 * Duty assignments (owner 16-Dec): a field officer sends an employee (or themself) to a client site for
 * one or more days, in a role the site's contract prices — duty hours come from that contract role.
 * Every write is a `duty_*` RPC; the employee answers through `duty_assignment_respond`.
 */
export type DutyPerson = { candidate_id: string; code: string | null; name: string | null; designation: string | null; home_unit_id: string | null; home_code: string | null; home: string | null };
export type DutySite = { unit_id: string; code: string | null; name: string | null; org: string | null };
export type DutyRole = { designation_id: string; designation: string | null; shift_hours: number; people: number };
export type DutyRow = {
  id: string; status: "pending" | "accepted" | "declined" | "cancelled" | "completed";
  duty_date: string; end_date: string; shift: DutyShift; start_time: string; duty_hours: number; role: string | null;
  unit_code: string | null; unit_name: string | null; address: string | null; person: string | null; person_code: string | null;
  assigned_by_name: string | null; decline_reason: string | null; decline_note: string | null; created_at: string;
  responded_at: string | null; followed_up: boolean; candidate_id: string; unit_id: string; designation_id: string | null;
  note: string | null; home_unit_id: string | null; home_code: string | null; home_name: string | null; last_day: boolean;
  person_mobile?: string | null;
  /** OT duty (owner 28-Dec): its own hours, started and ended apart from the normal duty. */
  is_ot?: boolean; ot_hours?: number | null; ot_started_at?: string | null; ot_ended_at?: string | null;
};
/** Hours of this duty: the OT hours for an OT duty, else the role's duty hours. */
export const dutyLength = (d: Pick<DutyRow, "is_ot" | "ot_hours" | "duty_hours">) => (d.is_ot ? (d.ot_hours ?? d.duty_hours) : d.duty_hours);
export type DutyShift = "morning" | "general" | "evening" | "night";

export const DUTY_SHIFTS: Array<{ key: DutyShift; label: string; start: string }> = [
  { key: "morning", label: "Morning", start: "07:00" },
  { key: "general", label: "General", start: "09:00" },
  { key: "evening", label: "Evening", start: "15:00" },
  { key: "night", label: "Night", start: "19:00" },
];

export const DUTY_DECLINE_REASONS = [
  "Not feeling well",
  "Family emergency",
  "On leave that day",
  "Already on duty elsewhere",
  "Too far / no transport",
  "Other",
];

export const MY_DUTIES_KEY = ["duty-assignments", "mine"] as const;
export const SENT_DUTIES_KEY = ["duty-assignments", "sent"] as const;

const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
};

export const searchDutyPeople = (q: string) => rpc<DutyPerson[]>("duty_assign_people", { _q: q });
/** Someone free to cover a duty: tier 1 = relieved at this site lately, 2 = posted there, 3 = another site in the same city. */
export type FreePerson = DutyPerson & { tier: 1 | 2 | 3; days_here: number; days_all: number };
export const fetchFreePeople = (unitId: string, from: string, to?: string) =>
  rpc<FreePerson[]>("duty_free_people", { _unit: unitId, _from: from, _to: to ?? from });

/** Why this person is suggested, in a few words. */
export function freePersonReason(p: Pick<FreePerson, "tier" | "days_here" | "home_code">): string {
  if (p.tier === 1) return `worked here ${p.days_here} ${p.days_here === 1 ? "day" : "days"} this month`;
  if (p.tier === 2) return "posted here";
  return p.home_code ? `same city, from ${p.home_code}` : "same city";
}
/** The first few to show, never the person who cannot come. The server's order is kept. */
export const topFreePeople = (rows: FreePerson[], leaveOut: string | null, max = 3) =>
  rows.filter((p) => p.candidate_id !== leaveOut).slice(0, max);

export const searchDutySites = (q: string) => rpc<DutySite[]>("duty_assign_sites", { _q: q });
export const fetchDutySiteRoles = (unitId: string) => rpc<DutyRole[]>("duty_assign_site_roles", { _unit: unitId });
/** The chosen contract role. One role can have two duty lengths (8 h and 12 h): without a length it is only clear when there is one. */
export function dutyRoleOf(roles: readonly DutyRole[], designationId: string | null, hours: number | null): DutyRole | null {
  const same = roles.filter((r) => r.designation_id === designationId);
  return (hours == null ? null : same.find((r) => r.shift_hours === hours)) ?? (same.length === 1 ? same[0] : null);
}
export const fetchDuties = (mode: "mine" | "sent") => rpc<DutyRow[]>("duty_assignments_list", { _mode: mode });

export const assignDuty = (a: {
  candidateId: string; unitId: string; from: string; to: string; shift: DutyShift; start: string; designationId: string; dutyHours?: number; note?: string; replacesId?: string | null; otHours?: number | null;
}) =>
  rpc<string>("duty_assign", {
    _candidate: a.candidateId, _unit: a.unitId, _date: a.from, _end: a.to, _shift: a.shift, _start: a.start,
    _designation: a.designationId, _note: a.note ?? null, _replaces: a.replacesId ?? null,
    ...(a.dutyHours ? { _duty_hours: a.dutyHours } : {}),
    ...(a.otHours ? { _is_ot: true, _ot_hours: a.otHours } : {}),
  });

export const respondDuty = (id: string, accept: boolean, reason?: string, note?: string) =>
  rpc<void>("duty_assignment_respond", { _id: id, _accept: accept, _reason: reason ?? null, _note: note ?? null });
export const cancelDuty = (id: string) => rpc<void>("duty_assignment_cancel", { _id: id });
export const markDutyFollowed = (id: string) => rpc<void>("duty_assignment_mark_followed", { _id: id });

/** "Thu 17 Dec" or "17 Dec – 19 Dec · 3 days". */
export function dutyDatesLabel(from: string, to: string, lang: DutyLang = "en"): string {
  const f = (d: string, wd = false) =>
    new Date(`${d}T00:00:00`).toLocaleDateString(`${lang}-IN`, { day: "numeric", month: "short", ...(wd ? { weekday: "short" } : {}) });
  if (!to || to === from) return f(from, true);
  return `${f(from)} – ${f(to)} · ${dutyText(lang, "days", { n: dutyDays(from, to) })}`;
}
export function dutyDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
export function dutyTimeLabel(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${ap}`;
}
export function todayIST(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}
