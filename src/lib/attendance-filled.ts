import { supabase } from "@/integrations/supabase/client";

/** Sites (by id) that already have any attendance marked inside their window. */
export async function fetchFilledUnits(
  periods: Array<{ unit_id: string; start: string; end: string }>,
) {
  const filled = new Set<string>();
  for (let i = 0; i < periods.length; i += 500) {
    const { data, error } = await supabase.rpc(
      "attendance_filled_units" as never,
      { p_periods: periods.slice(i, i + 500) } as never,
    );
    if (error) throw error;
    for (const row of (data ?? []) as Array<string | { attendance_filled_units: string }>) {
      filled.add(typeof row === "string" ? row : row.attendance_filled_units);
    }
  }
  return filled;
}
