import { supabase } from "@/integrations/supabase/client";

/** Managers ask Recruitment for a new hire or a rehire (`rec_hire_requests`, written only through RPCs). */
export type HireRequest = {
  id: string; request_no: string | null; kind: "new" | "rehire"; status: "requested" | "accepted" | "declined" | "cancelled";
  positions: number; reason: string; notes: string; needed_by: string | null; decision_note: string; created_at: string; decided_at: string | null;
  designation: { name: string; billable?: boolean | null } | null; branch: { name: string } | null; opening_id: string | null;
  requester: { full_name: string; employee_code: string | null } | null;
  former: { full_name: string; employee_code: string | null } | null;
  /** Basic details of a person the manager already found (name, mobile, licence…); empty for "N people" requests. */
  candidate_details: HireCandidateDetails | null;
  rec_candidate_id: string | null;
};

/** What a manager may fill for a named person — identity, bank and statutory details are filled later by Recruitment. */
export type HireCandidateDetails = Partial<Record<
  "full_name" | "mobile" | "email" | "date_of_birth" | "gender" | "father_name" | "present_address1" | "present_city" |
  "experience_years" | "licence_number" | "licence_type" | "expected_salary" | "languages" | "notes", string>>;

export const HIRE_DETAIL_LABELS: [keyof HireCandidateDetails, string][] = [
  ["full_name", "Name"], ["mobile", "Mobile"], ["email", "Email"], ["date_of_birth", "Date of birth"], ["gender", "Gender"],
  ["father_name", "Father's name"], ["present_address1", "Address"], ["present_city", "City"], ["experience_years", "Experience (years)"],
  ["licence_type", "Licence type"], ["licence_number", "Licence number"], ["expected_salary", "Expected salary"], ["languages", "Languages"], ["notes", "Notes"],
];

/** Where a named person from my request is in hiring (rec_candidates stage), for the requester. */
export const HIRE_STAGE_LABEL: Record<string, string> = {
  new: "With Recruitment", screening: "Being checked", round_1: "Interview", round_2: "Interview", round_3: "Interview",
  hr_approved: "Interviews cleared", pending_onboarding: "Offer waiting for approval", onboarded: "Joined", rejected: "Not selected",
  withdrawn: "Withdrawn", on_hold: "On hold",
};

export async function fetchMyHireProgress(): Promise<Record<string, { stage: string; employee_code: string | null }>> {
  const { data, error } = await supabase.rpc("rec_my_hire_request_progress" as never);
  if (error) throw error;
  const out: Record<string, { stage: string; employee_code: string | null }> = {};
  for (const r of (data ?? []) as unknown as { request_id: string; stage: string; employee_code: string | null }[]) out[r.request_id] = r;
  return out;
}

export const HIRE_REQUEST_STATUS: Record<HireRequest["status"], string> = {
  requested: "Waiting for Recruitment", accepted: "Accepted", declined: "Declined", cancelled: "Cancelled",
};

const SELECT = "id,request_no,kind,status,positions,reason,notes,needed_by,decision_note,created_at,decided_at,opening_id,candidate_details,rec_candidate_id," +
  "designation:designations!designation_id(name,billable),branch:branches!branch_id(name)," +
  "requester:candidates!requested_by(full_name,employee_code),former:candidates!rehire_candidate_id(full_name,employee_code)";

export async function fetchHireRequests(opts: { mine?: string | null; status?: string } = {}): Promise<HireRequest[]> {
  let q = supabase.from("rec_hire_requests" as never).select(SELECT).order("created_at", { ascending: false }).limit(200);
  if (opts.mine) q = q.eq("requested_by", opts.mine);
  if (opts.status) q = q.eq("status", opts.status);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as unknown as HireRequest[];
}

export async function requestHire(input: {
  kind: "new" | "rehire"; designationId: string | null; positions: number; reason: string; notes?: string;
  neededBy?: string | null; branchId?: string | null; rehireCandidateId?: string | null; details?: HireCandidateDetails | null;
}): Promise<string> {
  const { data, error } = await supabase.rpc("rec_request_hire" as never, {
    _kind: input.kind, _designation: input.designationId, _positions: input.positions, _reason: input.reason,
    _notes: input.notes ?? "", _needed_by: input.neededBy || null, _branch: input.branchId || null, _rehire_candidate: input.rehireCandidateId || null,
    _details: input.details ?? {},
  } as never);
  if (error) throw error;
  return data as unknown as string;
}

export async function decideHireRequest(id: string, accept: boolean, opts: { note?: string; billingClass?: string; workforceClass?: string; title?: string } = {}) {
  const { error } = await supabase.rpc("rec_hire_request_decide" as never, {
    _id: id, _accept: accept, _note: opts.note ?? "", _billing_class: opts.billingClass ?? "non_billable",
    _workforce_class: opts.workforceClass ?? "white_collar", _title: opts.title ?? null,
  } as never);
  if (error) throw error;
}

export async function cancelHireRequest(id: string) {
  const { error } = await supabase.rpc("rec_hire_request_cancel" as never, { _id: id } as never);
  if (error) throw error;
}

/** Department heads (or whoever Access Control's dashboard::w_hire_requests switch allows) may ask Recruitment for people. */
export async function fetchCanRequestHire(): Promise<boolean> {
  const { data, error } = await supabase.rpc("current_user_can_request_hire" as never);
  if (error) throw error;
  return data === true;
}
