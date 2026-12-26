import { useQuery } from "@tanstack/react-query";
import { istDateISO } from "./gst-tax";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "./supabase-batch";

type Period = { unitId: string; periodStart: string; periodEnd: string };
type Contract = { id?: string; unit_id: string; start_date: string; end_date: string | null; status: string; gst_option: string | null };

/** Rows arrive in the same order as fetchPeriodContract. */
function periodContract(contracts: Contract[], period: Period): Contract | null {
  const rows = contracts.filter((c) => c.unit_id === period.unitId);
  return rows.find((c) => c.start_date <= period.periodEnd && (!c.end_date || c.end_date >= period.periodStart))
    ?? rows.find((c) => c.status === "active") ?? null;
}
export const periodGstOption = (contracts: Contract[], period: Period): string | null => periodContract(contracts, period)?.gst_option ?? null;

async function loadContracts(periods: Period[]): Promise<Contract[]> {
  const ids = [...new Set(periods.map((p) => p.unitId))];
  const contracts: Contract[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await fetchAllPages<Contract>((from, to) => supabase.from("client_contracts")
      .select("id,unit_id,start_date,end_date,status,gst_option")
      .eq("record_type", "client").in("status", ["active", "expired"])
      .in("unit_id", ids.slice(i, i + 100))
      .order("start_date", { ascending: false }).order("status", { ascending: true })
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to));
    contracts.push(...rows);
  }
  return contracts;
}

export async function loadPeriodGstOptions(periods: Period[]): Promise<Map<string, string | null>> {
  const contracts = await loadContracts(periods);
  return new Map(periods.map((p) => [p.unitId, periodGstOption(contracts, p)]));
}

/** Sites whose period contract rounds the invoice total to the rupee: any role or rate with "Round off final billing rate" (same rule as the invoice page). */
export async function loadPeriodRounding(periods: Period[]): Promise<Set<string>> {
  const contracts = await loadContracts(periods);
  const siteOf = new Map(periods.flatMap((p) => { const c = periodContract(contracts, p); return c?.id ? [[c.id, p.unitId] as const] : []; }));
  const ids = [...siteOf.keys()];
  const [roles, rates] = await Promise.all([
    fetchInChunks<{ contract_id: string }>(ids, (chunk, a, b) => supabase.from("contract_resources" as never)
      .select("id,contract_id").in("contract_id", chunk).eq("round_off_final" as never, true as never).order("id").range(a, b)),
    fetchInChunks<{ contract_id: string }>(ids, (chunk, a, b) => supabase.from("contract_rate_revisions" as never)
      .select("id,contract_id").in("contract_id", chunk).in("status", ["approved", "expired"]).eq("round_off_final" as never, true as never).order("id").range(a, b)),
  ]);
  return new Set([...(roles ?? []), ...(rates ?? [])].flatMap((r) => siteOf.get(r.contract_id) ?? []));
}

/** GST choice of the contract running today at a site (arrears invoices, the client form's tax note). */
export function useCurrentGstOption(unitId: string | null | undefined) {
  return useQuery({
    queryKey: ["contract-gst-option", unitId],
    enabled: !!unitId,
    staleTime: 0,
    queryFn: async () => {
      const today = istDateISO();
      return (await loadPeriodGstOptions([{ unitId: unitId as string, periodStart: today, periodEnd: today }])).get(unitId as string) ?? null;
    },
  });
}
