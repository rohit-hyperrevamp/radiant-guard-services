import { supabase } from "@/integrations/supabase/client";

/** A manager asks for a person of the own team to be offboarded; Recruitment does the exit (`team_exit_requests`, RPCs only). */
export type TeamExit = {
  id: string; candidate_id: string; full_name: string; employee_code: string | null; designation: string | null; department: string | null;
  last_day: string; reason_id: string | null; reason: string; note: string; status: TeamExitStatus; decision_note: string;
  created_at: string; requested_by: string; mine: boolean;
};
export type TeamExitStatus = "requested" | "started" | "done" | "declined" | "cancelled";
export const TEAM_EXIT_QK = ["team-exits"] as const;
export const TEAM_EXIT_STATUS: Record<TeamExitStatus, string> = {
  requested: "Waiting for Recruitment", started: "Exit started", done: "Offboarded", declined: "Declined", cancelled: "Taken back",
};

const call = async <T,>(name: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw error;
  return data as unknown as T;
};
export const fetchTeamExits = (scope: "mine" | "team" | "hiring") => call<TeamExit[]>("team_exit_list", { _scope: scope });
export const askTeamExit = (candidate: string, lastDay: string, reason: string, note: string) =>
  call<string>("team_exit_request", { _candidate: candidate, _last_day: lastDay, _reason: reason, _note: note });
export const cancelTeamExit = (id: string) => call<null>("team_exit_cancel", { _id: id });
export const declineTeamExit = (id: string, note: string) => call<null>("team_exit_decline", { _id: id, _note: note });
export async function fetchExitReasons(): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase.from("offboarding_reasons").select("id,name").eq("enabled", true).order("sort_order");
  if (error) throw error;
  return data ?? [];
}
