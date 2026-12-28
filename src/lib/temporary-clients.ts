import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import type { InvoiceBundle } from "@/lib/invoice-bundles";

/**
 * Temporary clients (owner 28-Dec): a branch that takes guards for a few days is its own client with a TEMP
 * number, kept apart from the regular client. `units.is_temporary` decides (always on for TEMP numbers).
 */
export const TEMPORARY_CLIENTS_QK = ["temporary-client-ids"] as const;

export async function fetchTemporaryClientIds(): Promise<string[]> {
  await supabaseSessionReady();
  const db = supabase as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("units").select("id").eq("is_temporary", true).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    ids.push(...((data ?? []) as { id: string }[]).map((r) => r.id));
    if ((data ?? []).length < 1000) return ids;
  }
}

export function useTemporaryClientIds(): Set<string> {
  const q = useQuery({ queryKey: TEMPORARY_CLIENTS_QK, queryFn: fetchTemporaryClientIds, staleTime: 60_000 });
  return useMemo(() => new Set(q.data ?? []), [q.data]);
}

/** The list with the "Temporary clients" switch: on = temporary clients only, off = every client. */
export function pickTemporary<T>(rows: T[], on: boolean, ids: ReadonlySet<string>, idOf: (row: T) => string | null | undefined): T[] {
  return on ? rows.filter((r) => ids.has(idOf(r) ?? "")) : rows;
}

/** State-wise tabs: a client's temporary invoices are listed and exported apart from the regular ones. */
export type BundleTab = "regular" | "temporary";
export const bundleTabOf = (b: Pick<InvoiceBundle, "deployment">): BundleTab => (b.deployment === "temporary" ? "temporary" : "regular");
