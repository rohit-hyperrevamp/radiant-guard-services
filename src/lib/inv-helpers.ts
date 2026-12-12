import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";

/** Log an inventory module activity. Use module-name label e.g. "Purchase Orders". */
export function logInv(
  module: string,
  action: "create" | "update" | "delete" | "enable" | "disable" | "approve" | "reject" | "acknowledge" | "post" | "void" | "receive" | "issue" | "dispatch" | "adjust" | "writeoff",
  entityType: string,
  entityId: string,
  entityLabel: string,
  details?: Record<string, unknown>,
) {
  void logActivity({
    module,
    action,
    entityType,
    entityId,
    entityLabel,
    details: details ?? {},
  });
}

export type LocationType = "warehouse" | "branch" | "field_officer" | "guard" | "scrap";

export const LOCATION_TYPE_LABELS: Record<LocationType, string> = {
  warehouse: "Warehouse",
  branch: "Branch",
  field_officer: "Field Officer",
  guard: "Guard",
  scrap: "Scrap / Write-off",
};

export async function nextSeq(seqName: string): Promise<number> {
  const { data, error } = await supabase.rpc("nextval" as never, { sequence_name: seqName } as never);
  if (error) throw error;
  return Number(data ?? 0);
}

export function fmtNumber(prefix: string, n: number, width = 4): string {
  return `${prefix}-${String(n).padStart(width, "0")}`;
}

export async function getBalance(
  location_type: LocationType,
  location_id: string,
  item_id: string,
  size_value = "",
): Promise<number> {
  const { data, error } = await supabase
    .from("inv_stock_balances" as never)
    .select("qty")
    .eq("location_type", location_type)
    .eq("location_id", location_id)
    .eq("item_id", item_id)
    .eq("size_value", size_value)
    .maybeSingle();
  if (error) throw error;
  return Number((data as unknown as { qty?: number } | null)?.qty ?? 0);
}

export const STATUS_BADGE: Record<string, string> = {
  draft: "bg-secondary text-muted-foreground",
  open: "bg-blue-500/15 text-blue-700",
  partially_received: "bg-amber-500/15 text-amber-700",
  received: "bg-emerald-500/15 text-emerald-700",
  closed: "bg-emerald-500/15 text-emerald-700",
  cancelled: "bg-rose-500/15 text-rose-700",
  in_transit: "bg-amber-500/15 text-amber-700",
  dispatched: "bg-amber-500/15 text-amber-700",
  issued: "bg-blue-500/15 text-blue-700",
  acknowledged: "bg-emerald-500/15 text-emerald-700",
  completed: "bg-emerald-500/15 text-emerald-700",
  approved: "bg-emerald-500/15 text-emerald-700",
  pending: "bg-amber-500/15 text-amber-700",
};

export function statusBadgeClass(status: string): string {
  return STATUS_BADGE[status] ?? "bg-secondary text-muted-foreground";
}
