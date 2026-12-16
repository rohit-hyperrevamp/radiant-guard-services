-- duty_assignments_list: the officer's list carries the employee's phone (Call).
DROP FUNCTION IF EXISTS public.duty_assignments_list(text);
CREATE FUNCTION public.duty_assignments_list(_mode text)
RETURNS TABLE(id uuid, status text, duty_date date, end_date date, shift text, start_time time, duty_hours int, role text,
  unit_code text, unit_name text, address text, person text, person_code text, assigned_by_name text,
  decline_reason text, decline_note text, created_at timestamptz, responded_at timestamptz, followed_up boolean,
  candidate_id uuid, unit_id uuid, designation_id uuid, note text, home_unit_id uuid, home_code text, home_name text, last_day boolean, person_mobile text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  RETURN QUERY
  SELECT d.id, d.status, d.duty_date, d.end_date, d.shift, d.start_time, d.duty_hours, g.name::text,
         u.code, u.name, concat_ws(', ', nullif(u.client_address,''), nullif(u.client_city,'')),
         p.full_name, p.employee_code, b.full_name, d.decline_reason, d.decline_note, d.created_at, d.responded_at,
         d.followed_up_at IS NOT NULL, d.candidate_id, d.unit_id, d.designation_id, d.note,
         p.unit_id, hu.code, hu.name, (d.status = 'accepted' AND d.end_date = today),
         CASE WHEN _mode = 'sent' THEN p.mobile END
    FROM public.duty_assignments d
    JOIN public.units u ON u.id = d.unit_id
    JOIN public.candidates p ON p.id = d.candidate_id
    LEFT JOIN public.units hu ON hu.id = p.unit_id
    LEFT JOIN public.candidates b ON b.id = d.assigned_by
    LEFT JOIN public.designations g ON g.id = d.designation_id
   WHERE CASE WHEN _mode = 'sent' THEN d.assigned_by = me AND (d.created_at > now() - interval '45 days' OR d.end_date >= today)
              ELSE d.candidate_id = me AND d.end_date >= today - 1 AND d.status IN ('pending','accepted') END
   ORDER BY CASE WHEN _mode = 'sent' THEN ((d.status = 'declined' AND d.followed_up_at IS NULL) OR (d.status = 'accepted' AND d.end_date = today AND d.followed_up_at IS NULL))::int
                 ELSE (d.status = 'pending')::int END DESC,
            d.duty_date, d.start_time
   LIMIT 100;
END $$;
GRANT EXECUTE ON FUNCTION public.duty_assignments_list(text) TO authenticated;
REVOKE ALL ON FUNCTION public.duty_assignments_list(text) FROM PUBLIC, anon;
