-- Resources grid: billing + salary structure side by side, each with its proof.
--
-- 1. Salary rules live on each saved line (components / benefits / deductions /
--    employer_contributions jsonb) as an optional `salary` key — absent = same as
--    billing, so every existing role keeps paying exactly what it pays today.
-- 2. contract_structure_proofs: the client rate sheet (billing) and the wage
--    approval (salary) attached to a role, with the date each applies from.
-- 3. Salary rules may change only where Access Control does not explicitly
--    withhold Contracts › Salary structure (Edit). No row = whoever may edit the role.
-- Backups: _bak_contract_resources_grid_20261214, _bak_contract_rate_revisions_grid_20261214,
--          _bak_client_contracts_grid_20261214 (taken before this migration).

BEGIN;
SET LOCAL lock_timeout = '8s';

-- 2 ── proofs ----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.contract_structure_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.client_contracts(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES public.contract_resources(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('billing', 'salary')),
  file_path text NOT NULL CHECK (file_path LIKE 'structure-proofs/%'),
  file_name text NOT NULL,
  effective_from date,
  note text,
  uploaded_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contract_structure_proofs_resource_idx ON public.contract_structure_proofs (resource_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS contract_structure_proofs_contract_idx ON public.contract_structure_proofs (contract_id);

ALTER TABLE public.contract_structure_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_structure_proofs FROM anon;
GRANT SELECT, INSERT, DELETE ON public.contract_structure_proofs TO authenticated;
GRANT ALL ON public.contract_structure_proofs TO service_role;

-- Read = whoever can read the role (contract_resources RLS: contract scope + staff gate).
DROP POLICY IF EXISTS "structure proofs read" ON public.contract_structure_proofs;
CREATE POLICY "structure proofs read" ON public.contract_structure_proofs FOR SELECT TO authenticated
  USING (resource_id IN (SELECT id FROM public.contract_resources));

-- Attach / remove = Contracts edit; a salary proof also respects the Salary structure switch.
DROP POLICY IF EXISTS "structure proofs insert" ON public.contract_structure_proofs;
CREATE POLICY "structure proofs insert" ON public.contract_structure_proofs FOR INSERT TO authenticated
  WITH CHECK (
    resource_id IN (SELECT id FROM public.contract_resources)
    AND (public.current_user_module_access('contracts', 'edit') OR public.current_user_can_edit_contract_rates())
    AND (kind <> 'salary' OR COALESCE(public.current_user_explicit_permission('contracts', 'salary_structure', 'edit'), true))
  );
DROP POLICY IF EXISTS "structure proofs delete" ON public.contract_structure_proofs;
CREATE POLICY "structure proofs delete" ON public.contract_structure_proofs FOR DELETE TO authenticated
  USING (
    resource_id IN (SELECT id FROM public.contract_resources)
    AND (public.current_user_module_access('contracts', 'edit') OR public.current_user_can_edit_contract_rates())
    AND (kind <> 'salary' OR COALESCE(public.current_user_explicit_permission('contracts', 'salary_structure', 'edit'), true))
  );

DROP TRIGGER IF EXISTS zz_audit ON public.contract_structure_proofs;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.contract_structure_proofs
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('contracts');

-- Files: private contract-copies bucket, structure-proofs/<contract>/<resource>/<kind>/<file>
DROP POLICY IF EXISTS "structure proofs files read" ON storage.objects;
CREATE POLICY "structure proofs files read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'contract-copies' AND name LIKE 'structure-proofs/%'
         AND public.current_user_module_access('contracts', 'view'));
DROP POLICY IF EXISTS "structure proofs files write" ON storage.objects;
CREATE POLICY "structure proofs files write" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'contract-copies' AND name LIKE 'structure-proofs/%'
              AND (public.current_user_module_access('contracts', 'edit') OR public.current_user_can_edit_contract_rates()));
DROP POLICY IF EXISTS "structure proofs files delete" ON storage.objects;
CREATE POLICY "structure proofs files delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'contract-copies' AND name LIKE 'structure-proofs/%'
         AND (public.current_user_module_access('contracts', 'edit') OR public.current_user_can_edit_contract_rates()));

-- 3 ── salary rules guard ----------------------------------------------------------------------
-- The salary keys of a role's lines, in line order (null where a line has none).
CREATE OR REPLACE FUNCTION public.contract_lines_salary_rules(_components jsonb, _benefits jsonb, _deductions jsonb, _employer jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_array(
    (SELECT COALESCE(jsonb_agg(e -> 'salary' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_components) = 'array' THEN _components ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o)),
    (SELECT COALESCE(jsonb_agg(e -> 'salary' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_benefits) = 'array' THEN _benefits ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o)),
    (SELECT COALESCE(jsonb_agg(e -> 'salary' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_deductions) = 'array' THEN _deductions ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o)),
    (SELECT COALESCE(jsonb_agg(e -> 'salary' ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_employer) = 'array' THEN _employer ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o))
  );
$$;

CREATE OR REPLACE FUNCTION public.enforce_salary_structure_permission()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _new jsonb;
  _old jsonb;
BEGIN
  -- Server-side jobs (service role / definer functions without a user) are not limited here.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  _new := public.contract_lines_salary_rules(NEW.components, NEW.benefits, NEW.deductions, NEW.employer_contributions);
  IF TG_OP = 'UPDATE' THEN
    _old := public.contract_lines_salary_rules(OLD.components, OLD.benefits, OLD.deductions, OLD.employer_contributions);
  END IF;
  -- Only a real salary difference needs the switch: drop the nulls before comparing.
  IF jsonb_path_query_array(_new, '$[*][*] ? (@ != null)') = COALESCE(jsonb_path_query_array(_old, '$[*][*] ? (@ != null)'), '[]'::jsonb) THEN
    RETURN NEW;
  END IF;
  IF public.current_user_explicit_permission('contracts', 'salary_structure', 'edit') IS FALSE THEN
    RAISE EXCEPTION 'SALARY_STRUCTURE: Access Control does not allow you to change the salary structure (Contracts › Salary structure).'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS a0_salary_structure_permission ON public.contract_resources;
CREATE TRIGGER a0_salary_structure_permission
  BEFORE INSERT OR UPDATE OF components, benefits, deductions, employer_contributions ON public.contract_resources
  FOR EACH ROW EXECUTE FUNCTION public.enforce_salary_structure_permission();

COMMIT;
