import { supabase } from "@/integrations/supabase/client";
import { istDate } from "@/lib/dashboard-base";

/** One active contract whose agreement ends within the renewal window. */
export type ExpiringContract = { id: string; contract_code: string; unit_id: string; status: string; end_date: string };
export type DashboardMasterCounts = {
  orgs: number;
  units: number;
  employees: number;
  contractsActive: number;
  contractsExpiring: ExpiringContract[];
};

/** Normalises the RPC payload into the exact client shape (numbers, "" for missing ids/dates). */
export function parseMasterCountsPayload(data: unknown): DashboardMasterCounts | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (typeof d.employees !== "number" && typeof d.employees !== "string") return null;
  const expiring = Array.isArray(d.contractsExpiring) ? (d.contractsExpiring as Record<string, unknown>[]) : [];
  return {
    orgs: Number(d.orgs ?? 0),
    units: Number(d.units ?? 0),
    employees: Number(d.employees ?? 0),
    contractsActive: Number(d.contractsActive ?? 0),
    contractsExpiring: expiring.map(c => ({
      id: String(c.id ?? ""),
      contract_code: String(c.contract_code ?? ""),
      unit_id: String(c.unit_id ?? ""),
      status: String(c.status ?? "active"),
      end_date: String(c.end_date ?? "").slice(0, 10),
    })),
  };
}

/**
 * Current master totals, not historical monthly activity. Ordinary caller RLS applies (the RPC is
 * SECURITY INVOKER). The rule lives only in SQL (`dashboard_master_counts`, active client = active
 * site + live contract). A failed read throws, so the screen keeps its last good figures or shows
 * "—"; the figures are never worked out a second way in the browser.
 */
export async function fetchDashboardMasterCounts(scope?: Set<string>): Promise<DashboardMasterCounts> {
  const { data, error } = await supabase.rpc("dashboard_master_counts" as never, { p_scope: scope ? [...scope] : null, p_today: istDate() } as never);
  if (error) throw error;
  const parsed = parseMasterCountsPayload(data);
  if (!parsed) throw new Error("Client and contract counts could not be read.");
  return parsed;
}

export type DashboardExtras = { vehicles: number; fuelTotal: number; items: number };

/** Transport and inventory tile figures: vehicles, fuel spend in the period, inventory items. */
export async function fetchDashboardExtras(start: string, end: string): Promise<DashboardExtras> {
  const { data, error } = await supabase.rpc("dashboard_extra_counts" as never, { p_start: start, p_end: end } as never);
  if (error) throw error;
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.vehicles == null) throw new Error("Transport and inventory counts could not be read.");
  return { vehicles: Number(d.vehicles), fuelTotal: Number(d.fuelTotal ?? 0), items: Number(d.items ?? 0) };
}

export type EmployeeInsightsCounts = { employees: number; candidates: number; pendingApproval: number; offboarded: number };

/** Four candidate status counts in one RPC (one table scan); falls back to four head counts. */
export async function fetchEmployeeInsightsCounts(): Promise<EmployeeInsightsCounts> {
  try {
    const { data, error } = await supabase.rpc("employee_insights_counts" as never);
    const d = data as Record<string, unknown> | null;
    if (!error && d && typeof d === "object" && "employees" in d) {
      return { employees: Number(d.employees ?? 0), candidates: Number(d.candidates ?? 0), pendingApproval: Number(d.pendingApproval ?? 0), offboarded: Number(d.offboarded ?? 0) };
    }
  } catch {
    /* fall through */
  }
  const [employees, candidates, pendingApproval, offboarded] = await Promise.all([
    supabase.from("candidates").select("id", { count: "exact", head: true }).eq("is_enabled", true).in("status", ["active", "approved"]),
    supabase.from("candidates").select("id", { count: "exact", head: true }).in("status", ["draft", "submitted", "pending", "candidate"]),
    supabase.from("candidates").select("id", { count: "exact", head: true }).in("status", ["submitted", "pending"]),
    supabase.from("candidates").select("id", { count: "exact", head: true }).in("status", ["offboarded", "inactive", "exited"]),
  ]);
  return {
    employees: employees.count ?? 0,
    candidates: candidates.count ?? 0,
    pendingApproval: pendingApproval.count ?? 0,
    offboarded: offboarded.count ?? 0,
  };
}
