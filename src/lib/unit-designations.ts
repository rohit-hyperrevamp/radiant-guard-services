import { roleQuantity } from "@/lib/role-quantity";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchContractSiteRoles } from "@/lib/contract-structure";

export type UnitDesignation = { id: string; name: string; quantity: number; inContract: boolean };

/**
 * Designations (contracted role slots) available on a unit.
 *
 * "Security guard" is a ROLE, not a designation. Which designation a person
 * fills at a given unit is defined by that unit's active client contract
 * resources — that is what drives salary, payroll-day cap and attendance.
 */
export async function fetchUnitDesignations(unitId: string): Promise<UnitDesignation[]> {
  if (!unitId) return [];
  // Roles only (no rates) — readable by every back-office user.
  const roles = (await fetchContractSiteRoles([unitId]))
    .filter((r) => r.record_type === "client" && r.contract_status === "active")
    .sort((a, b) => (a.start_date ?? "").localeCompare(b.start_date ?? ""));
  const contractId = roles[0]?.contract_id;
  const resources = { data: roles.filter((r) => r.contract_id === contractId).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)) };

  const qty = new Map<string, number>();
  const ordered: string[] = [];
  for (const row of (resources.data ?? []) as Array<{ designation_id: string | null; quantity: number | null }>) {
    if (!row.designation_id) continue;
    if (!qty.has(row.designation_id)) ordered.push(row.designation_id);
    qty.set(row.designation_id, (qty.get(row.designation_id) ?? 0) + roleQuantity(row.quantity));
  }
  const { data: desigs, error: dErr } = await supabase
    .from("designations")
    .select("id, name")
    .eq("enabled", true)
    .order("name", { ascending: true });
  if (dErr) throw dErr;
  const all = (desigs ?? []) as Array<{ id: string; name: string }>;
  const nameById = new Map(all.map((d) => [d.id, d.name]));
  const contracted = ordered.map((id) => ({ id, name: nameById.get(id) ?? "—", quantity: qty.get(id) ?? 1, inContract: true }));
  const contractedIds = new Set(ordered);
  const other = all.filter((d) => !contractedIds.has(d.id)).map((d) => ({ ...d, quantity: 0, inContract: false }));
  return [...contracted, ...other];
}

export function useUnitDesignations(unitId: string | null | undefined) {
  return useQuery({
    queryKey: ["unit-designations", unitId ?? ""],
    enabled: Boolean(unitId),
    staleTime: 60_000,
    queryFn: () => fetchUnitDesignations(unitId as string),
  });
}

/** Per-unit designation chosen for a candidate, keyed by unit id. */
export async function fetchCandidateUnitDesignations(candidateId: string) {
  const { data, error } = await supabase
    .from("candidate_units")
    .select("unit_id, designation_id")
    .eq("candidate_id", candidateId);
  if (error) throw error;
  const map = new Map<string, string | null>();
  for (const r of (data ?? []) as Array<{ unit_id: string; designation_id: string | null }>) {
    map.set(r.unit_id, r.designation_id ?? null);
  }
  return map;
}
