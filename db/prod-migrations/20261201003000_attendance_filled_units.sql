-- Attendance list filters: "In progress" = open sheet WITH marks, "Open (not filled)" =
-- open sheet with NO marks. The row badge already shows In progress / Not filled from the
-- marks, but the filters only looked at sheet status, so both kinds appeared under each.
-- Returns the units (from the given periods) that have at least one marked day in their
-- own window. Runs as the caller (RLS applies) and uses idx_attendance_entries_unit_date.
CREATE OR REPLACE FUNCTION public.attendance_filled_units(p_periods jsonb)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
  SELECT (p->>'unit_id')::uuid
  FROM jsonb_array_elements(coalesce(p_periods, '[]'::jsonb)) p
  WHERE EXISTS (
    SELECT 1 FROM public.attendance_entries e
    WHERE e.unit_id = (p->>'unit_id')::uuid
      AND e.entry_date BETWEEN (p->>'start')::date AND (p->>'end')::date
      AND (coalesce(e.code, '') <> '' OR coalesce(e.ot_hours, 0) > 0)
  );
$function$;

GRANT EXECUTE ON FUNCTION public.attendance_filled_units(jsonb) TO authenticated;
