import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

/** Which sales person brought a client (server: crm_lead_sources — the name only, never a value). */
export type LeadSource = { contract_id: string; unit_id: string; lead_code: string; lead_from: string; won_at: string | null };

export function leadSourceOf(rows: LeadSource[] | undefined, by: { unitId?: string | null; contractId?: string | null }): LeadSource | null {
  if (!rows) return null;
  return (by.contractId ? rows.find((r) => r.contract_id === by.contractId) : undefined)
    ?? (by.unitId ? rows.find((r) => r.unit_id === by.unitId) : undefined) ?? null;
}

export function useLeadSources() {
  const session = useHasSupabaseSession();
  return useQuery({
    queryKey: ["crm", "lead-sources"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_lead_sources" as never);
      if (error) throw new Error(error.message);
      return (data as LeadSource[] | null) ?? [];
    },
    enabled: session, staleTime: 60_000, retry: false,
  }).data;
}
