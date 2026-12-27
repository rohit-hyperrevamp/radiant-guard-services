-- A mobile number with its last digits is how people log in, so two small lookups no longer hand anyone's number to every
-- signed-in person. Office staff (and field officers with sites) see what they saw before; guards and drivers get names only.
CREATE OR REPLACE FUNCTION public.get_user_display_name(_user_id uuid)
RETURNS TABLE(full_name text, mobile text, role_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.full_name, CASE WHEN _user_id = auth.uid() OR public.current_user_is_backoffice() THEN c.mobile END, c.role_key
  FROM auth.users u
  JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
  WHERE u.id = _user_id
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.list_active_field_officers()
RETURNS TABLE(id uuid, full_name text, employee_code text, mobile text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.id, c.full_name, c.employee_code, c.mobile, c.status
  FROM public.candidates c
  WHERE c.role_key = 'field_officer' AND c.status IN ('approved','active')
    AND (SELECT public.current_user_is_backoffice())
  ORDER BY c.full_name;
$$;
