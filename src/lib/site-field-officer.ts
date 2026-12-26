import { supabase } from "@/integrations/supabase/client";
import { fetchInChunks } from "@/lib/supabase-batch";

/** The first active field officer among these people (candidate_units has no database link to candidates to join on). */
export async function firstActiveFieldOfficer(candidateIds: string[]): Promise<{ id: string; full_name: string | null } | null> {
  const ids = [...new Set(candidateIds)];
  if (!ids.length) return null;
  const rows = await fetchInChunks<{ id: string; full_name: string | null }>(ids, (chunk, from, to) =>
    supabase.from("candidates").select("id, full_name").in("id", chunk).eq("role_key", "field_officer")
      .in("status", ["active", "approved"]).order("full_name").order("id").range(from, to) as never,
  );
  return rows[0] ?? null;
}
