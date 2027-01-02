import { useQuery } from "@tanstack/react-query";
import { istDateISO } from "./gst-tax";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "./supabase-batch";

type Period = { unitId: string; periodStart: string; periodEnd: string };
type Contract = { id?: string; unit_id: string; start_date: string; end_date: string | null; status: string; gst_option: string | null; experience_rates?: boolean | null; experience_months?: number | null };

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
      .select("id,unit_id,start_date,end_date,status,gst_option,experience_rates,experience_months")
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

/** Months of service after which a guard is on the client's Increment rate (the contract's own limit, else a year). */
export async function loadPeriodExperienceMonths(periods: Period[]): Promise<Map<string, number>> {
  const contracts = await loadContracts(periods);
  return new Map(periods.map((p) => {
    const c = periodContract(contracts, p);
    return [p.unitId, c?.experience_rates && Number(c.experience_months) > 0 ? Number(c.experience_months) : 12];
  }));
}
/** Whether the service limit was already completed when the period began (client annexure's Increment columns). */
export function onIncrementRate(joiningDate: string | null | undefined, periodStart: string, months = 12): boolean {
  const joined = String(joiningDate ?? "").slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(joined)) return false;
  const [y, m, d] = periodStart.slice(0, 10).split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return joined <= new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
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
