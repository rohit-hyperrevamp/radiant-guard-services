import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/supabase-batch";

/**
 * Contract STRUCTURE (sites, roles, shifts — never rates) for pages that only need to know which
 * roles a site's contract has. Contract rates stay behind Access Control (Contracts / Payroll /
 * Invoice view, else own sites); these RPCs serve every back-office user.
 */
export type ContractSite = { id: string; unit_id: string; status: string | null; start_date: string | null; end_date: string | null; record_type: string | null };
export type ContractSiteRole = {
  contract_id: string;
  unit_id: string;
  contract_status: string | null;
  start_date: string | null;
  record_type: string | null;
  designation_id: string | null;
  quantity: number | null;
  shift_hours: number | null;
  role_key: string | null;
  sort_order: number | null;
};

const rpc = (fn: string, args: Record<string, unknown>) => supabase.rpc(fn as never, args as never);

export async function fetchContractSites(unitIds: string[] | null): Promise<ContractSite[]> {
  if (unitIds && unitIds.length === 0) return [];
  return fetchAllPages<ContractSite>((from, to) => rpc("contract_sites", { _unit_ids: unitIds }).range(from, to) as never);
}

export async function fetchContractSiteRoles(unitIds: string[]): Promise<ContractSiteRole[]> {
  const ids = Array.from(new Set(unitIds.filter(Boolean)));
  if (!ids.length) return [];
  return fetchAllPages<ContractSiteRole>((from, to) => rpc("contract_site_roles", { _unit_ids: ids }).range(from, to) as never);
}

export async function fetchDesignationRoleKey(designationId: string): Promise<string> {
  const { data, error } = await rpc("designation_role_key", { _designation: designationId });
  if (error) throw error;
  return (data as string | null) ?? "";
}
