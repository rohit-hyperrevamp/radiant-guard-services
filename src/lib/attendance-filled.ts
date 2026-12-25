import { supabase } from "@/integrations/supabase/client";

/** Sites (by id) that already have any attendance marked inside their window. */
export async function fetchFilledUnits(
  periods: Array<{ unit_id: string; start: string; end: string }>,
) {
  const filled = new Set<string>();
  const chunks: (typeof periods)[] = [];
  for (let i = 0; i < periods.length; i += 500) chunks.push(periods.slice(i, i + 500));
  const answers = await Promise.all(
    chunks.map((chunk) => supabase.rpc("attendance_filled_units" as never, { p_periods: chunk } as never)),
  );
  for (const { data, error } of answers) {
    if (error) throw error;
    for (const row of (data ?? []) as Array<string | { attendance_filled_units: string }>) {
      filled.add(typeof row === "string" ? row : row.attendance_filled_units);
    }
  }
  return filled;
}
