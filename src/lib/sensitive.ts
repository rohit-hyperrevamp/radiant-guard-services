/**
 * Hidden employee details: one list of fields, one way to mask them, one rule for who may
 * reveal. The database decides (reveal_sensitive_value / request_sensitive_view, migration
 * 20261212180000_sensitive_view.sql); these helpers only decide what the screen shows first.
 */

export const SENSITIVE_FIELDS = [
  "aadhaar_number",
  "pan_number",
  "bank_account_number",
  "bank_ifsc",
  "uan",
  "esic_number",
  "date_of_birth",
] as const;

export type SensitiveField = (typeof SENSITIVE_FIELDS)[number];
export type SensitiveKind = "employee" | "recruit";

export const SENSITIVE_FIELD_LABELS: Record<SensitiveField, string> = {
  aadhaar_number: "Aadhaar",
  pan_number: "PAN",
  bank_account_number: "Bank account number",
  bank_ifsc: "IFSC",
  uan: "UAN",
  esic_number: "ESIC number",
  date_of_birth: "Date of birth",
};

/** Hours an approved "Request access" stays open (mirrors sensitive_view_grant_hours()). */
export const SENSITIVE_GRANT_HOURS = 24;

const ALIASES: Record<string, SensitiveField> = {
  aadhaar: "aadhaar_number",
  aadhar_number: "aadhaar_number",
  aadhaar_no: "aadhaar_number",
  pan: "pan_number",
  pan_no: "pan_number",
  account_number: "bank_account_number",
  bank_account: "bank_account_number",
  bank_account_no: "bank_account_number",
  ifsc: "bank_ifsc",
  ifsc_code: "bank_ifsc",
  uan_number: "uan",
  esic_no: "esic_number",
  esi_number: "esic_number",
  dob: "date_of_birth",
};

/** The hidden-detail field a record key holds, or null (e.g. "aadhaar_number", "dob"). */
export function sensitiveFieldOf(key: string): SensitiveField | null {
  const k = key.trim().toLowerCase();
  if ((SENSITIVE_FIELDS as readonly string[]).includes(k)) return k as SensitiveField;
  return ALIASES[k] ?? null;
}

export function isSensitiveField(key: string): boolean {
  return sensitiveFieldOf(key) !== null;
}

const X = "X";

/**
 * Masked text for a hidden detail. Shows only what helps recognise the record:
 * Aadhaar "XXXX XXXX 1234", PAN / account / UAN / ESIC last four, IFSC the bank code,
 * date of birth the year. Empty values return "".
 */
export function maskSensitive(field: SensitiveField, value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  if (field === "date_of_birth") {
    const year = raw.match(/(19|20)\d{2}/)?.[0];
    return year ? `XX-XX-${year}` : "XX-XX-XXXX";
  }
  const compact = raw.replace(/[\s-]/g, "");
  if (field === "bank_ifsc") {
    const bank = compact.slice(0, 4).toUpperCase();
    return bank + X.repeat(Math.max(compact.length - 4, 7));
  }
  if (field === "aadhaar_number") {
    return `XXXX XXXX ${compact.slice(-4)}`;
  }
  // PAN, bank account, UAN, ESIC: last four only; never show fewer than 4 X.
  if (compact.length <= 4) return X.repeat(4);
  const tail = compact.slice(-4);
  return X.repeat(Math.min(Math.max(compact.length - 4, 4), 12)) + tail;
}

/** Copy of a record with every hidden-detail value masked (for generic viewers / exports of a view). */
export function maskRecord<T extends Record<string, unknown>>(record: T): T {
  const out: Record<string, unknown> = { ...record };
  for (const [k, v] of Object.entries(out)) {
    const f = sensitiveFieldOf(k);
    if (f && v !== null && v !== undefined && v !== "") out[k] = maskSensitive(f, v);
  }
  return out as T;
}

export type SensitiveAccessRow = {
  request_id: string;
  kind: SensitiveKind;
  subject_id: string;
  field: SensitiveField;
  status: "pending" | "approved" | "rejected" | "cancelled" | "expired";
  expires_at: string | null;
  decision_note: string | null;
  created_at: string;
};

export type SensitiveAccessState =
  | { state: "allowed"; basis: "self" | "permission" | "grant"; expiresAt?: string | null }
  | { state: "pending"; requestId: string }
  | { state: "rejected"; note: string }
  | { state: "none" };

/**
 * What the eye button does for this person + field: reveal now, wait, or ask.
 * Mirrors the database rule: self > Access Control switch > active approved request.
 */
export function sensitiveAccessFor(opts: {
  field: SensitiveField;
  kind: SensitiveKind;
  subjectId: string | null | undefined;
  isSelf: boolean;
  canViewSensitive: boolean;
  rows: SensitiveAccessRow[];
  now?: number;
}): SensitiveAccessState {
  if (opts.isSelf && opts.kind === "employee") return { state: "allowed", basis: "self" };
  if (opts.canViewSensitive) return { state: "allowed", basis: "permission" };
  if (!opts.subjectId) return { state: "none" };
  const now = opts.now ?? Date.now();
  const mine = opts.rows.filter(
    (r) => r.subject_id === opts.subjectId && r.field === opts.field && (r.kind ?? "employee") === opts.kind,
  );
  const active = mine.find((r) => r.status === "approved" && r.expires_at && Date.parse(r.expires_at) > now);
  if (active) return { state: "allowed", basis: "grant", expiresAt: active.expires_at };
  const pending = mine.find((r) => r.status === "pending");
  if (pending) return { state: "pending", requestId: pending.request_id };
  // Rows arrive newest first; show the latest refusal only if nothing newer replaced it.
  const latest = mine[0];
  if (latest?.status === "rejected") return { state: "rejected", note: latest.decision_note ?? "" };
  return { state: "none" };
}

/**
 * A copy of an employee record with every hidden detail removed (left blank, not masked, so forms
 * never print "XXXX" as if it were the value). Used where a record feeds printable forms or files
 * for someone without `employees::view_sensitive`. UAN / ESIC numbers inside `compliance` too.
 */
export function withoutHiddenDetails<T extends Record<string, unknown>>(record: T): T {
  const out: Record<string, unknown> = { ...record };
  for (const key of Object.keys(out)) if (isSensitiveField(key)) out[key] = null;
  const compliance = out.compliance;
  if (compliance && typeof compliance === "object" && !Array.isArray(compliance)) {
    const c: Record<string, unknown> = { ...(compliance as Record<string, unknown>) };
    for (const key of Object.keys(c)) if (isSensitiveField(key) || /^(pages_)?(uan|esic(_no|_number)?|esi(_no|_number)?)$/i.test(key)) delete c[key];
    out.compliance = c;
  }
  const other = out.other_info;
  if (other && typeof other === "object" && !Array.isArray(other)) {
    const o: Record<string, unknown> = { ...(other as Record<string, unknown>) };
    for (const key of Object.keys(o)) if (isSensitiveField(key) || /^pages_(uan|esic|aadha|pan|bank|ifsc|dob|birth)/i.test(key)) delete o[key];
    const prof = o.pages_profile;
    if (prof && typeof prof === "object" && !Array.isArray(prof)) {
      const p: Record<string, unknown> = { ...(prof as Record<string, unknown>) };
      for (const key of Object.keys(p)) if (isSensitiveField(key) || /uan|esic|esi_|aadha|\bpan|bank|ifsc|dob|birth/i.test(key)) delete p[key];
      o.pages_profile = p;
    }
    out.other_info = o;
  }
  return out as T;
}
