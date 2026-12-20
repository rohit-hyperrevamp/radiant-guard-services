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
] as const;

export type PagesProfile = Partial<Record<(typeof TEXT_FIELDS)[number], string | null>> & {
  father_name?: string | null;
  blood_group?: string | null;
  height?: string | null;
  weight?: string | null;
  identification_marks?: string | null;
  uan?: string | null;
  esic?: string | null;
  family?: { name: string; relation: string | null; mobile: string; dob: string }[];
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
    blood_group: str(ph.blood_group),
    height: str(ph.height),
    weight: str(ph.weight),
    identification_marks: str(ph.identification_marks),
    uan: str(epf.uan_number),
    esic: str(esic.esic_number),
    family: ((d?.family_members ?? []) as any[])
      .filter((f) => str(f?.name))
      .map((f) => ({
        name: str(f.name)!,
        relation: name(f.relationship),
        mobile: mobile(f.mobile_number) ?? "",
        dob: day(f.dob) ?? "",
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
  const health = { ...(current.physical_health ?? {}) };
  let healthChanged = false;
  for (const k of ["blood_group", "height", "weight", "identification_marks"] as const) {
    if (p[k] && blank(health[k])) {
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
  if (compChanged) patch.compliance = comp;
  const contacts = Array.isArray(current.contacts) ? current.contacts : [];
  if (!contacts.length && p.family?.length) {
    patch.contacts = p.family.map((f) => ({
      name: f.name,
      relation: f.relation ?? "",
      mobile: f.mobile,
      dob: f.dob,
      address: "",
      is_emergency: false,
    }));
  }
  return { patch, differs };
}
