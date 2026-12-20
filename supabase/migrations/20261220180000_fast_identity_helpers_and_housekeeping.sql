-- Supabase review 20-Dec: speed up the identity helpers that every RLS policy calls,
-- keep finance_period_totals from bloating again, and lock scratch/backup tables
-- automatically.
--
-- 1. current_user_role_key / is_current_employee_active /
--    current_user_can_manage_unit_scope_assignment matched the signed-in user to
--    candidates with  u.email = 'phone-' || c.mobile || '@radiantguard.local',
--    which cannot use the mobile index: every call read all ~29k candidates
--    (~20 ms, several times per request). They now match on
--    c.mobile = current_user_mobile() (same digits pulled from the same email,
--    indexed). Verified 20-Dec: both rules give the identical 284 user→candidate
--    pairs. Ordering / EXISTS logic is unchanged, so results are the same.

CREATE OR REPLACE FUNCTION public.current_user_role_key()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select c.role_key
    from public.candidates c
   where c.mobile = public.current_user_mobile()
   order by (c.status = 'active' and coalesce(c.is_enabled, true)) desc,
            (c.status = 'active') desc,
            coalesce(c.is_enabled, true) desc,
            c.updated_at desc nulls last,
            c.created_at desc nulls last
   limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.is_current_employee_active()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user() OR EXISTS (
    SELECT 1
      FROM public.candidates c
     WHERE c.mobile = public.current_user_mobile()
       AND c.status IN ('active','approved')
       AND COALESCE(c.is_enabled, true) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.current_user_can_manage_unit_scope_assignment(_unit_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user()
    OR EXISTS (
      SELECT 1
      FROM public.candidates c
      JOIN public.role_permissions rp
        ON rp.role_key = c.role_key
      WHERE c.mobile = public.current_user_mobile()
        AND c.status IN ('approved', 'active')
        AND rp.module_key = 'organizations'
        AND rp.sub_module_key IN ('', 'unit_manager')
        AND rp.can_edit = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.candidates c
      JOIN public.units unit_row
        ON unit_row.id::text = _unit_id
      WHERE c.mobile = public.current_user_mobile()
        AND c.status IN ('approved', 'active')
        AND c.role_key = 'branch_manager'
        AND unit_row.branch_id::text IN (
          SELECT public.current_user_branch_scope_ids()
        )
    );
$function$;

-- 2. finance_period_totals is rewritten by the finance refresh every minute; it had
--    grown to 2.4 GB for ~12 MB of rows (VACUUM FULL 20-Dec → 14 MB). Leave room on
--    each page for in-place (HOT) updates and vacuum it far more often.
ALTER TABLE public.finance_period_totals SET (
  fillfactor = 70,
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_vacuum_threshold = 200,
  autovacuum_analyze_scale_factor = 0.05
);

-- 3. Scratch / backup tables (public tables whose name starts with "_", e.g.
--    _bak_*_YYYYMMDD) must never be readable through the API. 35 backups made on
--    18/19-Dec were left open (fixed by hand 20-Dec). From now on every new such
--    table is locked the moment it is created.
CREATE OR REPLACE FUNCTION public.lock_new_scratch_tables()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS rel
      FROM pg_event_trigger_ddl_commands() d
      JOIN pg_class c ON c.oid = d.objid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE d.object_type = 'table'
       AND n.nspname = 'public'
       AND c.relname LIKE '\_%'
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.rel);
    EXECUTE format('REVOKE ALL ON %s FROM anon, authenticated', r.rel);
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.lock_new_scratch_tables() FROM PUBLIC, anon, authenticated;

DROP EVENT TRIGGER IF EXISTS lock_new_scratch_tables;
CREATE EVENT TRIGGER lock_new_scratch_tables
  ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  EXECUTE FUNCTION public.lock_new_scratch_tables();

-- 4. current_user_unit_ids (called by most RLS checks) looks up sites by
--    account_manager_id with no index: a full read of units each call (~8 ms of ~14).
CREATE INDEX IF NOT EXISTS units_account_manager_id_idx ON public.units (account_manager_id);
