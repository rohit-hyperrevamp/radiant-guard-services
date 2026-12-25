/** One list of everything uploaded for an employee: ID pictures, then every other attached file. */
export type EmployeeFile = {
  key: string;
  label: string;
  url: string;
  kind: "image" | "pdf" | "other";
  /** The picture itself shows a hidden detail (Aadhaar, PAN, bank): its thumbnail stays blurred. */
  hidden: boolean;
};

const ID_SLOTS: [string, string][] = [
  ["photo_url", "Photo"],
  ["aadhaar_image_url", "Aadhaar front"],
  ["aadhaar_back_image_url", "Aadhaar back"],
  ["pan_image_url", "PAN card"],
  ["signature_url", "Signature"],
  ["esic_card_url", "ESIC card"],
];

/** Names used by imports, shown with one clean spelling. */
const CLEAN_NAMES: Record<string, string> = {
  "aadhar card": "Aadhaar front", "aadhaar card": "Aadhaar front",
  "aadhar back side": "Aadhaar back", "aadhaar back side": "Aadhaar back",
  "pan": "PAN card", "pan card": "PAN card", "bank pass book": "Bank passbook",
  "school lc": "School leaving certificate", "photo": "Photo", "signature": "Signature",
};

/** The file behind a link, whatever its signed token says. */
const filePath = (url: string) => url.split(/[?#]/)[0];

export function fileKind(url: string, name?: string | null): EmployeeFile["kind"] {
  const ext = [filePath(url), name ?? ""].map((s) => /\.([a-z0-9]+)$/i.exec(s)?.[1]?.toLowerCase()).find(Boolean) ?? "";
  if (ext === "pdf" || url.startsWith("data:application/pdf")) return "pdf";
  if (/^(png|jpe?g|jfif|webp|gif|heic|bmp)$/.test(ext) || url.startsWith("data:image/")) return "image";
  return "other";
}

export const isHiddenScan = (label: string) => /aadh?aar|aadhar|\bpan\b|bank|pass ?book|cheque|esic|\buan\b/i.test(label);

export function cleanFileLabel(raw: unknown): string {
  const text = String(raw ?? "").trim();
  return CLEAN_NAMES[text.toLowerCase()] ?? (text || "Document");
}

export function employeeFiles(record: Record<string, unknown>): EmployeeFile[] {
  const out: EmployeeFile[] = [];
  const seen = new Set<string>();
  const add = (label: string, url: unknown, name?: unknown) => {
    if (typeof url !== "string" || !url.trim() || seen.has(filePath(url))) return;
    seen.add(filePath(url));
    out.push({ key: `${out.length}-${label}`, label, url, kind: fileKind(url, typeof name === "string" ? name : null), hidden: isHiddenScan(label) });
  };
  for (const [column, label] of ID_SLOTS) add(label, record[column]);
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  for (const d of list(record.documents)) if (d) add(cleanFileLabel(d.type || d.label || d.name), d.url || d.file_url, d.name);
  for (const p of list(record.identification_proofs)) if (p) add(cleanFileLabel(p.type || "ID proof"), p.url);
  return out;
}

/** An employee is known by the employee ID; the candidate number shows only until that ID exists. */
export function personCode(r: { employee_code?: unknown; candidate_code?: unknown }): { label: string; code: string } {
  const code = String(r.employee_code ?? "").trim();
  return code ? { label: "Employee ID", code } : { label: "Candidate no.", code: String(r.candidate_code ?? "").trim() };
}
