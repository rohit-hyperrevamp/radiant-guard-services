import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { LOAN_STATE_LABEL, propertyLabel, type LoanStateKey } from "@/lib/asset-finance";

export type PropertyOption = { id: string; house_number: string; name: string; city: string; enabled: boolean; label: string };

export const PROPERTY_OPTIONS_KEY = ["admin", "properties", "options"] as const;

/**
 * Every property (switched-off ones too) so loans and expenses on an old property keep
 * their name; pickers offer only `enabled` ones.
 */
export function usePropertyOptions() {
  const ready = useHasSupabaseSession();
  return useQuery({
    queryKey: PROPERTY_OPTIONS_KEY,
    enabled: ready,
    staleTime: 60_000,
    queryFn: async (): Promise<PropertyOption[]> => {
      const { data, error } = await supabase
        .from("properties" as never)
        .select("id,house_number,name,city,enabled")
        .order("house_number", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((r) => {
        const p = { house_number: String(r.house_number ?? ""), name: String(r.name ?? "") };
        return {
          id: String(r.id),
          ...p,
          city: String(r.city ?? ""),
          enabled: r.enabled !== false,
          label: propertyLabel(p),
        };
      });
    },
  });
}

/** View / edit / delete for one Assets sub-module (Access Control row), plus export. */
export function useAssetAccess(sub: "asset_inventory" | "loan_manager" | "expense_manager") {
  const { canSub, canExport, isSuperAdmin } = useCurrentPermissions();
  return {
    canView: isSuperAdmin || canSub("assets", sub, "view"),
    canEdit: isSuperAdmin || canSub("assets", sub, "edit"),
    canDelete: isSuperAdmin || canSub("assets", sub, "delete"),
    canExport: canExport("assets"),
  };
}

const LOAN_TONE: Record<LoanStateKey, string> = {
  active: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  closing: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  overdue: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  default: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  closed: "bg-secondary text-muted-foreground",
  off: "bg-secondary text-muted-foreground",
};

export function LoanStatePill({ state }: { state: LoanStateKey }) {
  return (
    <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium", LOAN_TONE[state])}>
      {LOAN_STATE_LABEL[state]}
    </span>
  );
}

export function OnOffPill({ on, onLabel = "In use", offLabel = "Switched off" }: { on: boolean; onLabel?: string; offLabel?: string }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium",
        on ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-secondary text-muted-foreground",
      )}
    >
      {on ? onLabel : offLabel}
    </span>
  );
}

/** Label + value pair for read-only detail grids. */
export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

/** Supabase/Postgres error → message the user can act on. */
export function assetErrorText(e: unknown, fallback: string): string {
  const msg = (e as { message?: string } | null)?.message ?? "";
  if (/access here|row-level security|permission denied/i.test(msg)) return "You do not have permission to do this here.";
  return msg || fallback;
}
