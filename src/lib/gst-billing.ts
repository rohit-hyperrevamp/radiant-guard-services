import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { OrgSettings } from "@/lib/org-settings";
import { ALWAYS_IGST, normalizeState } from "./gst-tax";
export { taxSplit, normalizeState } from "./gst-tax";

export type GstBillingBranch = {
  id: string;
  code: string;
  name: string;
  gstin: string;
  registeredAddress: string;
  corporateAddress: string;
  stateName: string;
  stateCode: string;
  isDefault: boolean;
};

export async function loadGstBillingBranches(): Promise<GstBillingBranch[]> {
  const { data, error } = await supabase
    .from("branches")
    .select("id, code, name, gstin, registered_address, corporate_address, gst_state_name, gst_state_code, is_gst_default" as never)
    .eq("is_gst_billing_branch" as never, true);
  if (error) throw error;
  const rows = (data ?? []) as unknown as Array<{
    id: string; code: string; name: string | null; gstin: string | null;
    registered_address: string | null; corporate_address: string | null;
    gst_state_name: string | null; gst_state_code: string | null; is_gst_default: boolean | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name ?? "",
    gstin: row.gstin ?? "",
    registeredAddress: row.registered_address ?? "",
    corporateAddress: row.corporate_address ?? "",
    stateName: row.gst_state_name ?? "",
    stateCode: row.gst_state_code ?? "",
    isDefault: Boolean(row.is_gst_default),
  }));
}

export function useGstBillingBranches() {
  return useQuery({
    queryKey: ["gst-billing-branches"],
    queryFn: loadGstBillingBranches,
    staleTime: 5 * 60_000,
  });
}

export function resolveGstBillingBranch(
  branches: GstBillingBranch[],
  clientState: string | null | undefined,
  fallback?: OrgSettings | null,
  /** Contract GST choice: "Always IGST" is invoiced from the default registration. */
  gstOption?: string | null,
): GstBillingBranch | null {
  const state = normalizeState(clientState);
  const matched = gstOption === ALWAYS_IGST ? undefined : branches.find((branch) => normalizeState(branch.stateName) === state);
  if (matched) return matched;
  const configuredDefault = branches.find((branch) => branch.isDefault);
  if (configuredDefault) return configuredDefault;
  if (!fallback?.company_gstin) return null;
  return {
    id: fallback.id,
    code: "HQ",
    name: "Maharashtra Head Office",
    gstin: fallback.company_gstin,
    registeredAddress: fallback.registered_address ?? "",
    corporateAddress: fallback.corporate_address ?? "",
    stateName: fallback.company_state ?? "Maharashtra",
    stateCode: fallback.company_state_code ?? "27",
    isDefault: true,
  };
}

/** Radiant's printed addresses: the company's own for its main GST number, the branch's for another state's number. */
export function supplierAddresses(
  branch: { gstin?: string | null; registeredAddress?: string | null; corporateAddress?: string | null } | null | undefined,
  org: { company_gstin?: string | null; registered_address?: string | null; corporate_address?: string | null } | null | undefined,
): { registeredAddress: string; corporateAddress: string } {
  const own = !branch?.gstin || branch.gstin === org?.company_gstin;
  const pick = (ours?: string | null, theirs?: string | null) => (own ? ours || theirs : theirs || ours) || "";
  return {
    registeredAddress: pick(org?.registered_address, branch?.registeredAddress),
    corporateAddress: pick(org?.corporate_address, branch?.corporateAddress),
  };
}
