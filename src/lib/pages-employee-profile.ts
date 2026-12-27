/**
 * Pages Payroll employee profile → Radiant (owner 21-Dec). FILL-ONLY: a value
 * already in Radiant is never overwritten (changing a filled hidden detail still
 * needs the employee_sensitive_change approval); Pages values that differ from
 * Radiant's are only reported. Files are copied by the nightly sync (photo,
 * Aadhaar front/back, PAN, bank passbook, signature, other documents).
 */

const TEXT_FIELDS = [
  "date_of_birth",
  "religion",
  "caste_category",
  "marital_status",
  "birthplace",
  "alt_mobile",
  "present_address1",
  "present_address2",
  "present_city",
  "present_district",
  "present_state",
  "present_pincode",
  "permanent_address1",
  "permanent_address2",
  "permanent_city",
  "permanent_district",
  "permanent_state",
  "permanent_pincode",
  "emergency_contact_name",
  "emergency_contact_mobile",
  "emergency_contact_relation",
  "aadhaar_number",
  "pan_number",
  "bank_account_number",
  "bank_ifsc",
  "bank_name",
  "bank_branch",
  "bank_account_holder",
  "gender",
  "permanent_police_station",
  "present_police_station",
  "permanent_landmark",
  "present_landmark",
] as const;

export type PagesProfile = Partial<Record<(typeof TEXT_FIELDS)[number], string | null>> & {
  father_name?: string | null;
  blood_group?: string | null;
  height?: string | null;
  weight?: string | null;
  identification_marks?: string | null;
  chest?: string | null;
  waist?: string | null;
  shoe?: string | null;
  disability_percent?: string | null;
  epf_number?: string | null;
  esic_dispensary?: string | null;
  previous_esic_number?: string | null;
  is_ex_service?: boolean;
  /** other_info boxes: ex-service details, vehicles, second bank account. */
  other?: Record<string, string | { holder: string; account_number: string; ifsc: string; bank: string }>;
  id_proofs?: { type: string; number: string; valid_until: string }[];
  references?: { name: string; relation_type: string; mobile: string; email: string; address: string }[];
  uan?: string | null;
  esic?: string | null;
  languages?: string[];
  educations?: { education_name: string; course: string; institution: string; university: string; year_of_passing: string; percentage: string }[];
  experiences?: { company_name: string; designation: string; location: string; joined_date: string; resigned_date: string; reason: string; remarks: string }[];
  family?: { name: string; relation: string | null; mobile: string; dob: string; address?: string }[];
};

const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
const str = (v: unknown) => (v == null ? null : String(v).trim() || null);
const mobile = (v: unknown) => {
  const m = String(v ?? "")
    .replace(/\D/g, "")
    .slice(-10);
  return m.length === 10 ? m : null;
};
const day = (v: unknown) => {
  if (!v) return null;
  const s = String(v);
  if (s.includes("T")) {
    const t = Date.parse(s.endsWith("Z") ? s : `${s}Z`);
    return Number.isNaN(t) ? null : new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
  }
  return /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : null;
};
const name = (v: unknown) =>
  v && typeof v === "object" ? str((v as { name?: unknown }).name) : str(v);

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
/** Pages languages are free text ("Hindi", "Marthi", "And"): only real ones, spelled as Radiant lists them. */
const LANGUAGES: Record<string, string> = {
  english: "English", hindi: "Hindi", hindhi: "Hindi", hind: "Hindi", marathi: "Marathi", marthi: "Marathi",
  gujarati: "Gujarati", gujrati: "Gujarati", bengali: "Bengali", bangla: "Bengali", tamil: "Tamil", telugu: "Telugu",
  telgu: "Telugu", kannada: "Kannada", kanada: "Kannada", kanda: "Kannada", malayalam: "Malayalam", punjabi: "Punjabi",
  odia: "Odia", oriya: "Odia", assamese: "Assamese", assam: "Assamese", urdu: "Urdu", konkani: "Konkani", nepali: "Nepali",
};
/** Pages address block → one line. */
const oneLine = (a: any) =>
  typeof a === "string"
    ? (str(a) ?? "")
    : [a?.address_line_1, a?.address_line_2, name(a?.city), name(a?.district), name(a?.state), a?.pin_code].map(str).filter(Boolean).join(", ");
/** Identification marks as one line; earlier imports saved a list as text ('[]', '["Mole"]'). */
export function marksText(v: unknown): string {
  let list = v;
  if (typeof v === "string" && /^\s*\[.*\]\s*$/s.test(v)) {
    try { list = JSON.parse(v); } catch { list = v; }
  }
  return (Array.isArray(list) ? list : [list]).map((x) => str(x)).filter(Boolean).join(", ");
}
const marks = (v: unknown) => marksText(v) || null;
const positive = (v: unknown) => (Number(v) > 0 ? String(Number(v)) : null);

/** Details kept in other_info; only what Pages really holds. */
function otherFromPages(d: any): NonNullable<PagesProfile["other"]> {
  const out: NonNullable<PagesProfile["other"]> = {};
  const service = str(d?.ex_service?.details);
  if (d?.ex_service?.is_ex_service_man && service) out.ex_service_details = service;
  const vehicles = list(d?.vehicles).map((v) => name(v)).filter(Boolean).join(", ");
  if (vehicles) out.vehicle_type = vehicles;
  const b = d?.bank_accounts?.secondary?.details;
  if (str(b?.account_number))
    out.second_bank = {
      holder: str(b.account_holder_name) ?? "",
      account_number: str(b.account_number)!,
      ifsc: str(b.ifsc_code)?.toUpperCase() ?? "",
      bank: [str(b.bank_name), str(b.branch_name)].filter(Boolean).join(", "),
    };
  return out;
}
function idProofsFromPages(d: any) {
  return ([["Voter ID", d?.voter_id], ["Driving License", d?.driving_licence], ["Passport", d?.passport]] as const).flatMap(([type, x]) =>
    str(x?.number) ? [{ type, number: str(x.number)!, valid_until: day(x.expiry_date) ?? "" }] : [],
  );
}
const genderOf = (v: string | null) => (v ? v.toLowerCase() : null);

/** Pages `/api/employees/<id>` payload → flat profile. */
export function profileFromPages(d: any): PagesProfile {
  const pd = d?.personal_details ?? {};
  const cd = d?.contact_details ?? {};
  const pa = cd.present_address ?? {};
  const ma = cd.permanent_address ?? {};
  const ec = d?.emergency_contact ?? {};
  const ph = d?.physical ?? {};
  const b = d?.bank_accounts?.primary?.details ?? {};
  const epf = d?.compliance_components?.epf ?? {};
  const esic = d?.compliance_components?.esic ?? {};
  return {
    date_of_birth: day(pd.dob),
    religion: name(pd.religion),
    caste_category: name(pd.caste_category),
    marital_status: name(pd.marital_status),
    birthplace: str(pd.birth_place),
    father_name: str(pd.father_name),
    alt_mobile: mobile(cd.alt_mobile_number),
    present_address1: str(pa.address_line_1),
    present_address2: str(pa.address_line_2),
    present_city: name(pa.city),
    present_district: name(pa.district),
    present_state: name(pa.state),
    present_pincode: str(pa.pin_code),
    permanent_address1: str(ma.address_line_1),
    permanent_address2: str(ma.address_line_2),
    permanent_city: name(ma.city),
    permanent_district: name(ma.district),
    permanent_state: name(ma.state),
    permanent_pincode: str(ma.pin_code),
    emergency_contact_name: str(ec.name),
    emergency_contact_mobile: mobile(ec.mobile_number),
    emergency_contact_relation: name(ec.relationship),
    aadhaar_number: String(d?.aadhaar_card?.number ?? "").replace(/\D/g, "") || null,
    pan_number: str(d?.pan_card?.number)?.toUpperCase() ?? null,
    bank_account_number: str(b.account_number),
    bank_ifsc: str(b.ifsc_code)?.toUpperCase() ?? null,
    bank_name: str(b.bank_name),
    bank_branch: str(b.branch_name),
    bank_account_holder: str(b.account_holder_name),
    gender: genderOf(name(pd.gender)),
    permanent_police_station: name(d?.police_stations?.permanent),
    present_police_station: name(d?.police_stations?.present),
    permanent_landmark: str(ma.landmark),
    present_landmark: str(pa.landmark),
    languages: Array.from(new Set(list(d?.languages).map((l) => LANGUAGES[(name(l) ?? "").toLowerCase()] ?? "").filter(Boolean))),
    educations: list(d?.education)
      .map((e) => ({
        education_name: name(e?.type) ?? "",
        course: str(e?.course) ?? "",
        institution: str(e?.institution) ?? "",
        university: str(e?.university) ?? "",
        year_of_passing: str(e?.year_of_passing) ?? "",
        percentage: str(e?.percentage) ?? "",
      }))
      .filter((e) => e.education_name || e.course || e.institution || e.university),
    experiences: list(d?.experiences)
      .map((e) => ({
        company_name: str(e?.company_name) ?? "",
        designation: name(e?.designation) ?? "",
        location: str(e?.location) ?? "",
        joined_date: day(e?.joined_date) ?? "",
        resigned_date: day(e?.resigned_date) ?? "",
        reason: str(e?.reason) ?? "",
        remarks: "",
      }))
      .filter((e) => e.company_name),
    blood_group: str(ph.blood_group),
    height: str(ph.height),
    weight: str(ph.weight),
    identification_marks: marks(ph.identification_marks),
    chest: positive(ph.chest),
    waist: positive(ph.waist),
    shoe: positive(ph.shoe),
    disability_percent: positive(ph.physical_disability_percentage),
    epf_number: str(epf.epf_number),
    esic_dispensary: str(esic.esic_dispensary_name),
    previous_esic_number: str(esic.previous_esic_number),
    is_ex_service: !!d?.ex_service?.is_ex_service_man,
    other: otherFromPages(d),
    id_proofs: idProofsFromPages(d),
    references: list(d?.references)
      .filter((x) => str(x?.name))
      .map((x) => ({ name: str(x.name)!, relation_type: name(x.relation) ?? name(x.type) ?? "", mobile: mobile(x.mobile_number) ?? "", email: str(x.email) ?? "", address: oneLine(x.address) })),
    uan: str(epf.uan_number),
    esic: str(esic.esic_number),
    family: ((d?.family_members ?? []) as any[])
      .filter((f) => str(f?.name))
      .map((f) => ({
        name: str(f.name)!,
        relation: name(f.relationship),
        mobile: mobile(f.mobile_number) ?? "",
        dob: day(f.dob) ?? "",
        address: str(f.full_address) ?? oneLine(f.address),
      })),
  };
}

export type ProfilePatch = { patch: Record<string, unknown>; differs: string[] };

/** Fill-only patch for one Radiant employee row (`current` = the candidates row). */
export function fillOnlyPatch(current: Record<string, any>, p: PagesProfile): ProfilePatch {
  const patch: Record<string, unknown> = {};
  const differs: string[] = [];
  for (const k of TEXT_FIELDS) {
    const v = p[k];
    if (blank(v)) continue;
    if (blank(current[k])) patch[k] = v;
    else if (String(current[k]).trim().toLowerCase() !== String(v).trim().toLowerCase())
      differs.push(k);
  }
  const other = { ...(current.other_info ?? {}) };
  if (p.father_name && blank(other.father_name)) {
    other.father_name = p.father_name;
    patch.other_info = other;
  }
  for (const [k, v] of Object.entries(p.other ?? {})) {
    const bankEmpty = k === "second_bank" && blank(other.second_bank?.account_number);
    if (bankEmpty || (k !== "second_bank" && blank(other[k]))) {
      other[k] = v;
      patch.other_info = other;
    }
  }
  if (p.is_ex_service && !current.is_ex_service) patch.is_ex_service = true;
  const health = { ...(current.physical_health ?? {}) };
  let healthChanged = false;
  for (const k of ["blood_group", "height", "weight", "chest", "waist", "shoe", "disability_percent", "identification_marks"] as const) {
    if (p[k] && (blank(health[k]) || (k === "identification_marks" && !marksText(health[k])))) {
      health[k] = p[k];
      healthChanged = true;
    }
  }
  if (healthChanged) patch.physical_health = health;
  const comp = { ...(current.compliance ?? {}) };
  let compChanged = false;
  if (p.uan && blank(comp.uan)) {
    comp.uan = p.uan;
    comp.has_uan = true;
    compChanged = true;
  }
  if (p.esic && blank(comp.esic_number)) {
    comp.esic_number = p.esic;
    compChanged = true;
  }
  if (p.epf_number && blank(comp.epf_number) && blank(comp.pf_number)) {
    comp.epf_number = p.epf_number;
    compChanged = true;
  }
  for (const k of ["esic_dispensary", "previous_esic_number"] as const) {
    if (p[k] && blank(comp[k])) {
      comp[k] = p[k];
      compChanged = true;
    }
  }
  if (compChanged) patch.compliance = comp;
  for (const k of ["languages", "educations", "experiences", "references"] as const) {
    if (p[k]?.length && !(Array.isArray(current[k]) && current[k].length)) patch[k] = p[k];
  }
  const proofs = Array.isArray(current.identification_proofs) ? current.identification_proofs : [];
  const newProofs = (p.id_proofs ?? []).filter((x) => !proofs.some((y: any) => y?.type === x.type));
  if (newProofs.length)
    patch.identification_proofs = [...proofs, ...newProofs.map((x) => ({ ...x, issued_by: "", url: "" }))];
  const contacts = Array.isArray(current.contacts) ? current.contacts : [];
  if (!contacts.length && p.family?.length) {
    patch.contacts = p.family.map((f) => ({
      name: f.name,
      relation: f.relation ?? "",
      mobile: f.mobile,
      dob: f.dob,
      address: f.address ?? "",
      is_emergency: false,
    }));
  }
  return { patch, differs };
}
