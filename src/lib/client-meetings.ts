import { supabase } from "@/integrations/supabase/client";

/** Client meetings that are due (owner 31-Dec): field officer once a week per site, operations manager once in 2 weeks. */
export type ClientMeetingRow = {
  unit_id: string; unit_name: string; unit_code: string | null; customer_name: string | null; branch_name: string | null; address: string | null;
  latitude: number | null; longitude: number | null; last_meeting_at: string | null; meetings: number; due: boolean;
};
export type MeetingsDueRow = {
  candidate_id: string; name: string; code: string | null; role_key: string; mobile: string | null; sites: number; due: number;
  due_sites: { unit_id: string; name: string; code: string | null; last: string | null }[];
};

export async function fetchClientMeetings(candidateId: string): Promise<ClientMeetingRow[]> {
  const { data, error } = await supabase.rpc("my_client_meetings" as never, { _candidate: candidateId } as never);
  if (error) throw error;
  return (data ?? []) as unknown as ClientMeetingRow[];
}
export async function fetchMeetingsDue(): Promise<MeetingsDueRow[]> {
  const { data, error } = await supabase.rpc("client_meetings_due_list" as never);
  if (error) throw error;
  return (data ?? []) as unknown as MeetingsDueRow[];
}

export const dueWords = (isManager: boolean) => (isManager ? "Client meeting due (once in 2 weeks)" : "Client meeting due this week");
/** Sites that need a client meeting first, then the nearest, then by name. */
export function byDueThenNear<T extends { due: boolean; distance: number | null; name: string }>(a: T, b: T): number {
  return Number(b.due) - Number(a.due) || ((a.distance ?? 1e12) - (b.distance ?? 1e12)) || a.name.localeCompare(b.name);
}
