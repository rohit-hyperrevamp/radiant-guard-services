import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Client real names (owner 22-Dec): `units.name` is the client's real invoice name (their sales
 * register); `units.alias_name` keeps the nickname / earlier name. Lists that do not read the units
 * table themselves use this map so a site can still be found by its nickname.
 */
export const UNIT_ALIASES_QK = ["unit-aliases"] as const;

export async function loadUnitAliases(): Promise<Map<string, string>> {
  const db = supabase as unknown as { from: (t: string) => any };
  const out = new Map<string, string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("units").select("id, alias_name").not("alias_name", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { id: string; alias_name: string | null }[]) if (r.alias_name) out.set(r.id, r.alias_name);
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export function useUnitAliases() {
  return useQuery({ queryKey: UNIT_ALIASES_QK, queryFn: loadUnitAliases, staleTime: 10 * 60_000 });
}

/** Name to print as the invoice party: the real name alone once set, else organisation + site. */
export function unitPartyName(unit: { name?: string | null; customer_name?: string | null; real_name_source?: string | null } | null | undefined): string {
  if (!unit) return "";
  if (unit.real_name_source && unit.name) return unit.name;
  return [unit.customer_name, unit.name].filter(Boolean).join("_");
}
