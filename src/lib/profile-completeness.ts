import { DETAIL_TYPES, DOCUMENT_TYPES, documentEvidence, missingDocumentDetails } from "@/lib/document-followup";

/** One line of HR's follow-up list for the signed-in person (`my_document_followup`). */
export type MyPendingRow = { id: string; purpose: string; start_date: string | null; missing: string[]; missing_details: string[]; due: string | null };
/** What the person already sent and where it stands (`my_document_items`). */
export type MyItemState = { key: string; status: "submitted" | "verified" | "rejected"; note: string | null; created_at: string; reviewed_at: string | null; file_name?: string | null };
export type MyItems = { files: MyItemState[]; details: MyItemState[] };

/** Details an employee may type from the phone (the rest are filled by HR). */
export const SELF_DETAILS: Record<string, { type: string; placeholder: string; inputMode?: "numeric" | "tel" | "text" }> = {
  aadhaar_number: { type: "text", placeholder: "12-digit Aadhaar number", inputMode: "numeric" },
  pan_number: { type: "text", placeholder: "ABCDE1234F" },
  bank_account: { type: "text", placeholder: "Account number", inputMode: "numeric" },
  bank_ifsc: { type: "text", placeholder: "IFSC e.g. SBIN0001234" },
  bank_name: { type: "text", placeholder: "Bank name" },
  date_of_birth: { type: "date", placeholder: "" },
  present_address: { type: "text", placeholder: "House, street, city, PIN" },
  permanent_address: { type: "text", placeholder: "House, street, city, PIN" },
  emergency_contact: { type: "tel", placeholder: "10-digit mobile", inputMode: "tel" },
};

export type ProfileItem = {
  key: string;
  label: string;
  /** How the person adds it: own photo, a file, a typed detail, the checklist (signed letters), or through HR. */
  how: "photo" | "file" | "detail" | "checklist" | "hr";
  state: "done" | "review" | "again" | "missing";
  /** HR's note when it was sent back. */
  note?: string | null;
};
export type ProfileCompleteness = { items: ProfileItem[]; done: number; total: number; pct: number; toDo: ProfileItem[]; withHr: ProfileItem[] };

const ID_FILES = ["aadhaar_front", "aadhaar_back", "pan", "signature"];
const DETAILS = Object.keys(SELF_DETAILS);

/**
 * How complete a person's own profile is, from what is really on record.
 * A detail counts when it is saved on the employee record. A file counts when it is on record or was sent
 * and not refused; a file that is not here is asked for only when HR's own list asks for it (HR may already
 * hold it from hiring). Something waiting for HR is neither missing nor done.
 */
export function profileCompleteness(
  record: Record<string, unknown>, pending: MyPendingRow[] = [], sent: MyItems = { files: [], details: [] },
): ProfileCompleteness {
  const items: ProfileItem[] = [];
  const evidence = new Set(documentEvidence(record));
  const files = new Map(sent.files.map((f) => [f.key, f]));
  const details = new Map(sent.details.map((d) => [d.key, d]));
  const askedFiles = new Set(pending.flatMap((p) => p.missing));
  const askedDetails = new Set(pending.flatMap((p) => p.missing_details));

  items.push({ key: "photo", label: "Photo", how: "photo", state: record.photo_url ? "done" : files.get("photo")?.status === "submitted" ? "review" : "missing" });

  const missing = new Set(missingDocumentDetails(record, DETAILS));
  for (const key of new Set([...DETAILS, ...askedDetails])) {
    const mine = details.get(key);
    const gone = key in SELF_DETAILS ? missing.has(key) : true;
    items.push({
      key, label: DETAIL_TYPES[key] ?? key.replace(/_/g, " "), how: key in SELF_DETAILS ? "detail" : "hr",
      state: !gone ? "done" : mine?.status === "submitted" ? "review" : mine?.status === "rejected" ? "again" : "missing",
      note: gone && mine?.status === "rejected" ? mine.note : null,
    });
  }

  for (const key of new Set([...ID_FILES, ...askedFiles])) {
    if (key === "photo") continue;
    const mine = files.get(key);
    const asked = askedFiles.has(key);
    const state: ProfileItem["state"] | null = asked ? (mine?.status === "rejected" ? "again" : "missing")
      : evidence.has(key) || mine?.status === "verified" ? "done"
      : mine?.status === "submitted" ? "review"
      : mine?.status === "rejected" ? "again" : null;
    if (!state) continue;
    items.push({
      key, label: DOCUMENT_TYPES[key] ?? key.replace(/_/g, " "), how: key.startsWith("signed_") ? "checklist" : "file",
      state, note: state === "again" ? mine?.note : null,
    });
  }

  const done = items.filter((i) => i.state === "done").length;
  const order = { again: 0, missing: 1 } as Record<string, number>;
  const toDo = items.filter((i) => i.state === "again" || i.state === "missing").sort((a, b) => order[a.state] - order[b.state]);
  return {
    items, done, total: items.length,
    // Never round up to 100% while something is still open.
    pct: Math.floor((done / items.length) * 100),
    toDo, withHr: items.filter((i) => i.state === "review"),
  };
}

/** Family names and similar simple words kept in `other_info`; import data and hidden numbers never show. */
const OTHER_INFO_LABELS: Record<string, string> = {
  father_name: "Father's name", mother_name: "Mother's name", spouse_name: "Husband / wife", education_level: "Education", rejoined_on: "Rejoined on",
  ex_service_details: "Ex-service", vehicle_type: "Can drive", vehicle_number: "Vehicle number",
};
export function readableOtherInfo(info: Record<string, unknown> | null | undefined): { label: string; value: string }[] {
  return Object.entries(OTHER_INFO_LABELS).flatMap(([key, label]) => {
    const v = info?.[key];
    const value = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    return value ? [{ label, value }] : [];
  });
}
