-- Contract STRUCTURE (sites, roles, shifts — no money) for back-office pages that only need to know
-- which roles a site's contract has. Rates stay behind contract_scope_gate (Contracts / Payroll /
-- Invoice view, else own sites).
CREATE OR REPLACE FUNCTION public.contract_sites(_unit_ids uuid[] DEFAULT NULL)
RETURNS TABLE (id uuid, unit_id uuid, status text, start_date date, end_date date, record_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT c.id, c.unit_id, c.status, c.start_date, c.end_date, c.record_type
    FROM client_contracts c
   WHERE public.current_user_is_backoffice() AND c.unit_id IS NOT NULL
     AND (_unit_ids IS NULL OR c.unit_id = ANY (_unit_ids))
   ORDER BY c.id;
$$;

CREATE OR REPLACE FUNCTION public.contract_site_roles(_unit_ids uuid[])
RETURNS TABLE (contract_id uuid, unit_id uuid, contract_status text, start_date date, record_type text,
               designation_id uuid, quantity integer, shift_hours integer, role_key text, sort_order integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT c.id, c.unit_id, c.status, c.start_date, c.record_type, r.designation_id, r.quantity, r.shift_hours, r.role_key, r.sort_order
    FROM client_contracts c JOIN contract_resources r ON r.contract_id = c.id
   WHERE public.current_user_is_backoffice() AND c.unit_id = ANY (_unit_ids)
   ORDER BY c.id, r.sort_order, r.id;
$$;

CREATE OR REPLACE FUNCTION public.designation_role_key(_designation uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT r.role_key FROM contract_resources r
   WHERE public.current_user_is_backoffice() AND r.designation_id = _designation AND r.role_key IS NOT NULL
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.contract_sites(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contract_site_roles(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.designation_role_key(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_sites(uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.contract_site_roles(uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.designation_role_key(uuid) TO authenticated, service_role;
