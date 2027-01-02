// What a NEW client site from a sales deal must have before the deal can go to leadership (owner 15-Dec).
// Mirrors SQL `crm_unit_setup_missing` (db/prod-migrations/20261215330000_crm_client_setup_before_approval.sql)
// item for item and with the same names — keep both in step. "Statutory & inclusions checked" is met by saving
// the client form, so it is not a field here.

export type ClientSetupFields = {
  branchId?: string | null;
  billingName?: string | null;
  billingAddress1?: string | null;
  billingPincode?: string | null;
  billingState?: string | null;
  gstPayable?: boolean | null;
  gstNumber?: string | null;
  /** "Unregistered" = the client has no GST number (many housing societies); GST is still charged. */
  gstType?: string | null;
  esicBranchId?: string | null;
  clientType?: string | null;
  hrExecutiveId?: string | null;
  payrollManagerId?: string | null;
  salarySlipRequired?: boolean | null;
};

/** Client-form step → the deal items it holds. */
export const CLIENT_SETUP_STEP: Record<string, string> = {
  Branch: "organization",
  GSTIN: "details",
  "Billing name": "billing",
  "Billing address": "billing",
  "Billing pincode": "billing",
  "Billing state": "billing",
  "ESIC branch": "inclusions",
  "Client type": "mappings",
  "HR executive": "mappings",
  "Payroll manager": "mappings",
  "Salary slip (yes / no)": "mappings",
};

const blank = (v: string | null | undefined) => !(v ?? "").trim();

/** Missing items, in the same order and wording as the database check. `gstRequired` = the contract charges GST. */
export function clientSetupMissing(u: ClientSetupFields, gstRequired: boolean): string[] {
  const out: string[] = [];
  if (!u.branchId) out.push("Branch");
  if (blank(u.billingName)) out.push("Billing name");
  if (blank(u.billingAddress1)) out.push("Billing address");
  if (!/^\d{6}$/.test(u.billingPincode ?? "")) out.push("Billing pincode");
  if (blank(u.billingState)) out.push("Billing state");
  if (gstRequired && !(u.gstPayable && u.gstType === "Unregistered" && blank(u.gstNumber)) && (!u.gstPayable || !/^[0-9]{2}[A-Z0-9]{13}$/.test((u.gstNumber ?? "").toUpperCase()))) out.push("GSTIN");
  if (!u.esicBranchId) out.push("ESIC branch");
  if (blank(u.clientType)) out.push("Client type");
  if (!u.hrExecutiveId) out.push("HR executive");
  if (!u.payrollManagerId) out.push("Payroll manager");
  if (u.salarySlipRequired == null) out.push("Salary slip (yes / no)");
  return out;
}
