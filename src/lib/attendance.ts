export type AttendanceScopeType = "state" | "customer" | "branch" | "unit";

export type AttendanceScopeAssignment = {
  candidate_id: string;
  scope_type: AttendanceScopeType;
  scope_id: string;
};

export type AttendanceUnitContext = {
  id: string;
  branch_id: string | null;
  customer_id: string | null;
  billing_state: string | null;
  client_state?: string | null;
};

const FIELD_OFFICER_ROLE_KEYS = new Set(["field_officer", "field_officer"]);
const SECURITY_GUARD_ROLE_KEYS = new Set(["guard", "security_guard"]);

// Back-office / non-billable roles that must NEVER appear on a muster roll.
const NON_BILLABLE_ROLE_KEYS = new Set([
  "field_officer",
  "branch_manager",
  "hr",
  "payroll",
  "hr_executive",
  "leadership",
  "transport",
  "inventory",
  "admin",
  "super_admin",
  "user",
  "accounts",
  "operations",
  "operations_manager",
  "area_manager",
  "regional_manager",
]);

export function isNonBillableRoleKey(roleKey: string | null | undefined) {
  const k = (roleKey || "").toLowerCase().trim();
  if (!k) return false;
  return NON_BILLABLE_ROLE_KEYS.has(k);
}

const FIELD_OFFICER_KEYWORDS = ["field officer", "field-officer", "fieldofficer", "fo "];
const SECURITY_GUARD_KEYWORDS = ["security guard", "guard", "security-guard", "sg ", "security_guard"];

function matchDesignation(name: string, keywords: string[]) {
  const normalized = (name || "").toLowerCase().trim();
  if (!normalized) return false;
  return keywords.some((keyword) => normalized.includes(keyword.trim()));
}

export function matchesAttendanceScope(unit: AttendanceUnitContext, assignment: AttendanceScopeAssignment) {
  if (assignment.scope_type === "unit") return assignment.scope_id === unit.id;
  if (assignment.scope_type === "branch") return Boolean(unit.branch_id) && assignment.scope_id === unit.branch_id;
  if (assignment.scope_type === "customer") return Boolean(unit.customer_id) && assignment.scope_id === unit.customer_id;
  if (assignment.scope_type === "state") { const st = unit.client_state || unit.billing_state; return Boolean(st) && assignment.scope_id === st; }
  return false;
}

/**
 * The one test for "this line is a Field Officer line". Field Officers are
 * non-billable at client sites: payroll and the invoice leave off only lines in
 * this designation, and the attendance sheet uses the same test, so a
 * back-office person's billable line (e.g. Security Guard) is shown wherever it
 * is billed.
 */
export function isFieldOfficerDesignationName(name: string | null | undefined) {
  return /field[\s-]*officer/i.test(name || "");
}

/**
 * Whether the attendance sheet shows a person. Back-office staff stay off
 * client-site musters, except when they have attendance saved on a billable
 * (non Field Officer) line there: payroll and the invoice count those lines, so
 * the sheet must show them too — sheet, payroll and invoice never disagree.
 */
export function attendanceSheetShowsPerson(params: {
  isNonBillable: boolean;
  unitIsNonBillable: boolean;
  entries: Array<{ code?: string | null; ot_hours?: number | string | null; designation_id?: string | null }>;
  designationName: (id: string) => string | null | undefined;
}) {
  if (!params.isNonBillable || params.unitIsNonBillable) return true;
  return params.entries.some(
    (e) =>
      (String(e.code ?? "").trim() !== "" || Number(e.ot_hours) > 0) &&
      !isFieldOfficerDesignationName(params.designationName(String(e.designation_id ?? ""))),
  );
}

export function classifyAttendanceEmployee(roleKey: string | null | undefined, designation: string) {
  const normalizedRole = (roleKey || "").toLowerCase().trim();

  if (FIELD_OFFICER_ROLE_KEYS.has(normalizedRole)) return "field_officer" as const;
  if (SECURITY_GUARD_ROLE_KEYS.has(normalizedRole)) return "security_guard" as const;
  if (matchDesignation(designation, FIELD_OFFICER_KEYWORDS)) return "field_officer" as const;
  if (matchDesignation(designation, SECURITY_GUARD_KEYWORDS)) return "security_guard" as const;

  return null;
}