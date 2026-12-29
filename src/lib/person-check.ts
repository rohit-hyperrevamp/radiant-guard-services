import { supabase } from "@/integrations/supabase/client";
import { formatDate } from "@/lib/format";
import { withUploadRetry, prepareUpload } from "@/lib/robust-upload";
import { fetchRehireBlockReason, findCandidateByAadhaar } from "@/lib/workflows";

/**
 * "Is this person already in the records?" — asked before anyone is added (Aadhaar first, mobile when the
 * Aadhaar is not at hand). The database decides (`person_check`); hidden details never come back.
 */
export type PersonVerdict = "new" | "left" | "active" | "in_progress" | "blocked";
export type CheckedPerson = {
  id: string;
  full_name: string;
  employee_code: string | null;
  candidate_code: string | null;
  status: string | null;
  unit_id: string | null;
  last_site: string | null;
  left_on: string | null;
  temporary?: boolean;
  /** A temporary request of mine that Recruitment sent back: it can be corrected and sent again. */
  sent_back?: { note: string | null } | null;
  resignation_url?: string | null;
  id_card_url?: string | null;
};
export type PersonCheck = {
  verdict: PersonVerdict;
  by: "aadhaar" | "mobile";
  person?: CheckedPerson;
  other_records?: Array<{ employee_code: string | null; status: string | null; last_site: string | null; left_on: string | null }>;
  block_reason?: string | null;
  open_rehire?: { id: string; request_number: string | null } | null;
};
export type SameName = { id: string; full_name: string; employee_code: string | null; last_site: string | null; working: boolean; blocked: boolean };

const rpc = (fn: string, args: Record<string, unknown> = {}) => supabase.rpc(fn as never, args as never);

/** The function is not in the database yet (app released before its migration). */
export const isMissingFunction = (e: { code?: string | null; message?: string | null } | null | undefined): boolean =>
  !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function/i.test(e.message ?? ""));

export const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
export const isAadhaar = (v: string) => /^\d{12}$/.test(digits(v));
export const isMobile = (v: string) => /^[6-9]\d{9}$/.test(digits(v));

export async function checkPerson(input: { aadhaar?: string; mobile?: string; exclude?: string }): Promise<PersonCheck> {
  const aadhaar = digits(input.aadhaar);
  const { data, error } = await rpc("person_check", {
    _aadhaar: aadhaar || null,
    _mobile: aadhaar ? null : digits(input.mobile),
    _exclude: input.exclude ?? null,
  });
  if (!error) return data as unknown as PersonCheck;
  if (!isMissingFunction(error)) throw error;
  // Older database: the lookup used so far (Aadhaar only).
  const found = aadhaar ? await findCandidateByAadhaar(aadhaar) : null;
  if (!found || found.id === input.exclude) return { verdict: "new", by: aadhaar ? "aadhaar" : "mobile" };
  const block = await fetchRehireBlockReason(found.id);
  return {
    verdict: block ? "blocked" : found.status === "inactive" ? "left" : ["active", "approved"].includes(found.status ?? "") ? "active" : "in_progress",
    by: "aadhaar",
    person: { ...found, last_site: null, left_on: null },
    block_reason: block,
  };
}

export async function findSameName(name: string): Promise<SameName[]> {
  const { data, error } = await rpc("person_same_name", { _full_name: name });
  if (error) {
    if (isMissingFunction(error)) return [];
    throw error;
  }
  return (data ?? []) as unknown as SameName[];
}

/** What the screen says about a check, in plain words. */
export function personCheckText(c: PersonCheck): { tone: "good" | "warn" | "stop"; title: string; detail: string } {
  const p = c.person;
  const id = p?.employee_code || p?.candidate_code || "no ID";
  const who = `${p?.full_name || "This person"} (${id})`;
  const site = p?.last_site ? ` at ${p.last_site}` : "";
  switch (c.verdict) {
    case "new":
      return { tone: "good", title: "New person", detail: "Not in our records. Continue." };
    case "blocked":
      return { tone: "stop", title: "Cannot be hired", detail: `${who} — ${c.block_reason || "marked Do not rehire."}` };
    case "active":
      return {
        tone: "stop",
        title: "Already working with us",
        detail: `${who} is working${site}${p?.temporary ? " as a temporary employee" : ""}. Do not add them again.`,
      };
    case "in_progress":
      if (p?.sent_back) return { tone: "warn", title: "Sent back to you", detail: `${who}: ${p.sent_back.note || "please correct it"}. Fill it again and send.` };
      return { tone: "warn", title: "Already being added", detail: `${who} is ${p?.status === "pending" ? "waiting for approval" : p?.status === "rejected" ? "sent back for changes" : "saved as a draft"}. Open it and finish it there.` };
    case "left":
      return c.open_rehire
        ? { tone: "warn", title: "Rehire already sent", detail: `${who} is waiting for rehire approval${c.open_rehire.request_number ? ` (${c.open_rehire.request_number})` : ""}.` }
        : { tone: "warn", title: "Worked with us before", detail: `${who} last worked${site || " with us"}${p?.left_on ? `, left ${formatDate(p.left_on)}` : ""}.` };
  }
}

// ------------------------------------------------------------------ temporary people

export type EmployeeSection = "active" | "temporary" | "to_complete" | "inactive";
/** Temporary employee IDs are TEMP + a number, given only by the database. */
export const isTempCode = (code: string | null | undefined) => /^TEMP\d+$/.test(code ?? "");

/** Which section of the Employees page a person belongs to. */
export function employeeSection(p: {
  status: string | null;
  is_enabled: boolean | null;
  employee_code: string | null;
  onboarding_details?: unknown;
}): EmployeeSection {
  if (!p.is_enabled || p.status === "inactive") return "inactive";
  if (!isTempCode(p.employee_code)) return "active";
  return (p.onboarding_details as { hire_kind?: string } | null | undefined)?.hire_kind === "regular" ? "to_complete" : "temporary";
}

export type TemporaryState = {
  candidate_id: string;
  kind: "temporary" | "to_complete";
  missing: string[];
  request_id: string | null;
  step_name: string | null;
  waiting_on: string[];
  can_act: boolean;
  sent_back_note: string | null;
};
export const TEMPORARY_QK = ["temporary-people"] as const;

/** Null = the database has no temporary-hiring yet; the feature then stays hidden. */
export async function fetchTemporaryPeople(): Promise<Map<string, TemporaryState> | null> {
  const { data, error } = await rpc("temporary_people");
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  return new Map(((data ?? []) as unknown as TemporaryState[]).map((r) => [r.candidate_id, r]));
}

/** One short line for the list: who it waits on, why it came back, or what is missing. */
export function temporaryStateText(s: TemporaryState): string {
  if (s.request_id) return s.can_act ? "Waiting for your approval" : `Waiting for approval${s.waiting_on.length ? ` · ${s.waiting_on.slice(0, 2).join(", ")}` : ""}`;
  if (s.sent_back_note) return `Sent back: ${s.sent_back_note}`;
  if (!s.missing.length) return "All details filled";
  return `${s.missing.length} missing: ${s.missing.join(", ")}`;
}

export type NewTemporary = {
  fullName: string;
  mobile: string;
  aadhaar?: string;
  photoUrl: string;
  unitId: string;
  designationId: string;
  shiftHours?: number | null;
  reliever?: boolean;
  startDate?: string | null;
  kind: "temporary" | "regular";
  fromAttendance?: boolean;
  sheetCode?: string | null;
  /** Asked by the field officer: how many days, and where the person lives. */
  days?: number | null;
  address?: string;
  aadhaarFront?: string;
  aadhaarBack?: string;
  /** The same key for a repeated tap gives the same person. */
  requestKey: string;
};
/** `waiting` = sent to Recruitment; the TEMP ID comes with their approval. */
export type CreatedPerson = { id: string; employee_code: string; full_name: string; waiting?: boolean };

export async function createTemporaryEmployee(p: NewTemporary): Promise<CreatedPerson> {
  const { data, error } = await rpc("create_temporary_employee", {
    _full_name: p.fullName.trim(),
    _mobile: digits(p.mobile),
    _photo_url: p.photoUrl,
    _unit_id: p.unitId,
    _designation_id: p.designationId,
    _shift_hours: p.shiftHours || null,
    _is_reliever: !!p.reliever,
    _aadhaar: digits(p.aadhaar) || null,
    _start_date: p.startDate ?? null,
    _kind: p.kind,
    _from_attendance: !!p.fromAttendance,
    _sheet_code: p.sheetCode ?? null,
    ...(p.days ? { _days: p.days, _address: p.address?.trim() ?? "", _aadhaar_front: p.aadhaarFront || null, _aadhaar_back: p.aadhaarBack || null } : {}),
    _request_key: p.requestKey,
  });
  if (error) throw error;
  return data as unknown as CreatedPerson;
}

export async function requestMakeRegular(candidateId: string, note = ""): Promise<void> {
  const { error } = await rpc("temporary_make_regular", { _candidate_id: candidateId, _note: note });
  if (error) throw error;
}

/**
 * The "Create employee" button on attendance (Access Control: Employees → Create employee from attendance).
 * "on" / "off" as the owner set it; "legacy" = database without the switch, nothing changes there.
 */
export type CreateFromAttendance = "on" | "off" | "legacy";
export async function fetchCreateFromAttendance(): Promise<CreateFromAttendance> {
  const { data, error } = await rpc("current_user_can_create_from_attendance");
  if (error) {
    if (isMissingFunction(error)) return "legacy";
    throw error;
  }
  return (data as unknown) === true ? "on" : "off";
}

/** Photo of a new person, kept in the private employee files (never under their Aadhaar number). */
export async function uploadPersonPhoto(file: File): Promise<string> {
  const { blob, ext, contentType } = await prepareUpload(file);
  const path = `photo/new-${crypto.randomUUID()}.${ext}`;
  await withUploadRetry(async () => {
    const { error } = await supabase.storage.from("candidate-files").upload(path, blob, { upsert: false, contentType });
    if (error) throw error;
  });
  const { data, error } = await withUploadRetry(() =>
    supabase.storage.from("candidate-files").createSignedUrl(path, 60 * 60 * 24 * 365 * 10),
  );
  if (error || !data) throw error ?? new Error("The photo could not be saved");
  return data.signedUrl;
}

/** Sheet dates to a start date the database accepts: the first worked day, never in the future. */
export function sheetStartDate(rows: ReadonlyArray<{ entry_date: string }>, periodStart: string, today: string): string {
  const first = rows.map((r) => r.entry_date).sort()[0] ?? periodStart;
  return first > today ? today : first;
}
