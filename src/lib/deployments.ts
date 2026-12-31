import { supabase } from "@/integrations/supabase/client";
import type { ControlKind } from "@/lib/control-room";
import { startLabel } from "@/lib/control-room";
import type { DayProof } from "@/lib/day-proofs";

/**
 * Control room dashboard and temporary deployment alerts (owner 31-Dec,
 * `20261231260000_control_room_dashboard_and_deployments.sql`). Everything is read and written through the
 * database functions; they decide who may see, send, answer and finish.
 */
export type DayState = "live" | "present" | "absent" | "leave" | "unmarked";
export type KindCount = { total: number; live: number; present: number; absent: number; leave: number; unmarked: number };
export type Overview = { at: string; kinds: Partial<Record<ControlKind, KindCount>> };
export type TodayRow = { id: string; name: string; code?: string; kind: ControlKind; state: DayState; in_at?: string; site?: string; area_state?: string; district?: string; mobile?: string };
export type ClientVisitRow = {
  id: string; code: string | null; name: string; org: string | null; state: string | null; district: string | null; visits: number; meetings: number;
  /** Client meetings in the 4 weeks before, oldest first. */
  past: number[]; last_visit: string | null; last_meeting: string | null; who: string | null; there: boolean; officers: string | null;
};
export type VisitShow = "all" | "met" | "visited" | "none" | "there";
export type ClientVisits = {
  week: string; this_week: boolean; clients: number; visited: number; met: number; none: number; there: number; visits: number; meetings: number; total: number;
  states: string[]; districts: string[]; rows: ClientVisitRow[];
};

/** One visit or client meeting with its proof, as the shared proof card draws it. */
export type ClientVisit = { person: string; code: string | null; role: string | null; mobile: string | null; state: "done" | "there" | "hold" | "open" | "cancelled"; cancel_reason: string | null; asked_by: string | null; proof: DayProof };
export type ClientHistory = { all: number; meetings: number; visits: number; finished: number; people: number; rows: ClientVisit[] };

export type DeploymentStatus = "sent" | "accepted" | "declined" | "done" | "cancelled";
export type Deployment = {
  id: string; status: DeploymentStatus; candidate_id: string; name: string; code?: string; role_key: string; role?: string; mobile?: string;
  unit_id: string; unit_code?: string; site: string; address?: string; lat?: number; lng?: number; state?: string; district?: string;
  people_needed: number; start_date: string; end_date: string; start_time?: string; asked_by: "call" | "email" | "other"; message: string;
  sent_by: string; sent_by_mobile?: string; created_at: string; reply?: string; responded_at?: string; no_answer_at?: string;
  placed?: number; done_note?: string; done_at?: string; cancelled_at?: string; rings: number; sent_again?: boolean;
  people: Array<{ name: string; code?: string; how: "temporary" | "duty"; state: "ready" | "waiting" | "sent_back" }>;
};
export type DeploymentShow = "open" | "declined" | "done" | "cancelled" | "all";
export type DeploymentPage = {
  counts: Record<"all" | "open" | "waiting" | "accepted" | "declined" | "done" | "cancelled" | "declined_open" | "done_today", number>;
  rows: Deployment[];
};
export type Area = { name: string; n: number };
export type DeployPerson = { id: string; name: string; code?: string; role?: string; mobile?: string; site?: string; on_duty: boolean; has_app: boolean; areas?: string; km?: number; open_alerts: number };
export type DeployPeople = { total: number; on_duty: number; states: Area[]; districts: Area[]; rows: DeployPerson[] };
export type DeploySite = { id: string; code: string | null; name: string; state: string | null; district: string | null };

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as unknown as T;
}
export const DEPLOYMENTS = "deployment-alerts";
export const MY_DEPLOYMENTS = "my-deployments";

export const fetchOverview = () => call<Overview>("control_room_overview");
export const fetchToday = (kind: string, state: string, search: string, page: number) =>
  call<{ total: number; rows: TodayRow[] }>("control_room_today_list", { _kind: kind, _state: state, _search: search, _page: page });
export const fetchClientVisits = (p: { week: string | null; show: VisitShow; state: string; district: string; search: string; page: number }) =>
  call<ClientVisits>("control_room_client_visits", { _week: p.week, _show: p.show, _state: p.state, _district: p.district, _search: p.search, _page: p.page });
export type ControlChartData = {
  days: Array<{ d: string; guard: number; field_officer: number; driver: number; others: number }>;
  weeks: Array<{ w: string; visits: number; meetings: number }>;
  top: Array<{ name: string; code: string | null; visits: number; meetings: number }>;
};
export const fetchCharts = () => call<ControlChartData>("control_room_charts");
export const fetchClientHistory = (unit: string, show: "all" | "met" | "visited", page: number) => call<ClientHistory>("control_room_client_history", { _unit: unit, _show: show, _page: page });
export const fetchDeployments = (show: DeploymentShow, search: string, page: number, id?: string | null) =>
  call<DeploymentPage>("deployment_list", { _show: show, _search: search, _page: page, _id: id ?? null });
export const fetchMyDeployments = () => call<Deployment[]>("deployment_mine");
export const searchDeploySites = (q: string) => call<DeploySite[]>("deployment_sites", { _q: q });
export const fetchDeployPeople = (p: { kind: ControlKind; state: string; district: string; search: string; unit: string | null; page: number }) =>
  call<DeployPeople>("deployment_people", { _kind: p.kind, _state: p.state, _district: p.district, _search: p.search, _unit: p.unit, _page: p.page });
export const sendDeployment = (p: { candidate: string; unit: string; people: number; from: string; to: string; time: string; askedBy: string; message: string; replaces?: string | null; requestKey: string }) =>
  call<{ id: string; has_app: boolean }>("deployment_send", {
    _candidate: p.candidate, _unit: p.unit, _people: p.people, _from: p.from, _to: p.to, _time: p.time || null, _asked_by: p.askedBy, _message: p.message, _replaces: p.replaces ?? null, _request_key: p.requestKey,
  });
export const answerDeployment = (id: string, accept: boolean, reason?: string) => call<Deployment>("deployment_answer", { _id: id, _accept: accept, _reason: reason ?? null });
export const finishDeployment = (id: string, placed: number, note?: string) => call<Deployment>("deployment_done", { _id: id, _placed: placed, _note: note?.trim() || null });
export const cancelDeployment = (id: string, reason: string) => call<void>("deployment_cancel", { _id: id, _reason: reason });

const sum = (a: KindCount, b: KindCount): KindCount => ({
  total: a.total + b.total, live: a.live + b.live, present: a.present + b.present, absent: a.absent + b.absent, leave: a.leave + b.leave, unmarked: a.unmarked + b.unmarked,
});
const NONE: KindCount = { total: 0, live: 0, present: 0, absent: 0, leave: 0, unmarked: 0 };
/** One card per kind; drivers only for people who may see them. Everybody else (managers, office) is the last card. */
export function overviewCards(o: Overview | undefined): Array<{ kind: ControlKind | "others"; label: string; n: KindCount }> {
  const k = o?.kinds ?? {};
  const cards: Array<{ kind: ControlKind | "others"; label: string; n: KindCount }> = [
    { kind: "guard", label: "Guards", n: k.guard ?? NONE },
    { kind: "field_officer", label: "Field officers", n: k.field_officer ?? NONE },
  ];
  if (k.driver) cards.push({ kind: "driver", label: "Drivers", n: k.driver });
  const others = sum(k.ops ?? NONE, k.staff ?? NONE);
  if (others.total) cards.push({ kind: "others", label: "Managers and office", n: others });
  return cards;
}

export const DAY_STATE_LABEL: Record<DayState, string> = { live: "On duty now", present: "Came today", absent: "Absent", leave: "Leave or off", unmarked: "Not marked yet" };

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** "31 Dec" or "31 Dec to 2 Jan", with the start time when there is one. */
export function deploymentWhen(d: Pick<Deployment, "start_date" | "end_date" | "start_time">): string {
  return `${day(d.start_date)}${d.end_date > d.start_date ? ` to ${day(d.end_date)}` : ""}${d.start_time ? `, ${startLabel(d.start_time)}` : ""}`;
}
/** "1 visit", "2 visits". */
export const countWord = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
export const guardsWord = (n: number) => `${n} ${n === 1 ? "guard" : "guards"}`;

/** What the control room reads on a row, and how loud it is. */
export function deploymentState(d: Pick<Deployment, "status" | "no_answer_at" | "placed" | "people_needed" | "people" | "sent_again">): { label: string; tone: "wait" | "bad" | "go" | "done" | "off" } {
  if (d.status === "sent") return d.no_answer_at ? { label: "No answer, please call", tone: "bad" } : { label: "Waiting for answer", tone: "wait" };
  if (d.status === "accepted") return { label: d.people.length ? `Accepted, ${d.people.length} of ${d.people_needed} added` : "Accepted", tone: "go" };
  if (d.status === "declined") return d.sent_again ? { label: "Refused, sent again", tone: "off" } : { label: "Refused", tone: "bad" };
  if (d.status === "done") return { label: `Done, ${d.placed ?? 0} of ${d.people_needed} placed`, tone: "done" };
  return { label: "Cancelled", tone: "off" };
}

/** Monday of the week `n` weeks away from `week` (a Monday, YYYY-MM-DD). */
export function moveWeek(week: string, n: number): string {
  const d = new Date(`${week}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * n);
  return d.toISOString().slice(0, 10);
}
export const weekLabel = (week: string) => {
  const end = new Date(`${week}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return `${day(week)} to ${day(end.toISOString().slice(0, 10))}`;
};
