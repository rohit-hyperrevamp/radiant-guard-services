-- People-journey test 24-Dec. NOT APPLIED YET — review, then apply.
-- 1. Blacklist ("Do not rehire") also blocks adding the same person again as a NEW joiner (same mobile or Aadhaar).
-- 2. A rehire request moves only through its workflow step: the requester could set its step / status directly.
-- 3. "Documents to verify" notices go only to people who can really verify (department / designation rows counted).
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_no_hire_new_record()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE who record; m text := right(regexp_replace(coalesce(NEW.mobile, ''), '\D', '', 'g'), 10);
        a text := regexp_replace(coalesce(NEW.aadhaar_number, ''), '\D', '', 'g');
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- server jobs match people themselves
  SELECT c.full_name, c.employee_code INTO who FROM public.candidates c
   WHERE c.no_hire AND ((length(m) = 10 AND right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 10) = m)
      OR (length(a) = 12 AND regexp_replace(coalesce(c.aadhaar_number, ''), '\D', '', 'g') = a)) LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION '% (employee %) is blacklisted (Do not rehire) and cannot be added again.',
      who.full_name, coalesce(nullif(who.employee_code, ''), '-') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;
CREATE INDEX IF NOT EXISTS candidates_no_hire_idx ON public.candidates (id) WHERE no_hire;
DROP TRIGGER IF EXISTS a0_candidates_no_hire_insert ON public.candidates;
CREATE TRIGGER a0_candidates_no_hire_insert BEFORE INSERT ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_no_hire_new_record();

CREATE OR REPLACE FUNCTION public.rehire_requests_step_gate()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE first_step int; approval_step int; next_step int;
BEGIN
  IF auth.uid() IS NULL OR public.is_admin_user() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT min(s.step_order) INTO first_step FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
     WHERE d.key = NEW.workflow_key AND s.is_active;
    SELECT min(s.step_order) INTO approval_step FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
     WHERE d.key = NEW.workflow_key AND s.is_active AND s.step_order > first_step;
    NEW.status := 'pending';
    NEW.current_step_order := coalesce(approval_step, first_step, NEW.current_step_order);
    RETURN NEW;
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.current_step_order IS NOT DISTINCT FROM OLD.current_step_order
     AND NEW.previous_candidate_id IS NOT DISTINCT FROM OLD.previous_candidate_id
     AND NEW.new_candidate_id IS NOT DISTINCT FROM OLD.new_candidate_id
     AND NEW.requested_by IS NOT DISTINCT FROM OLD.requested_by THEN
    RETURN NEW;
  END IF;
  IF NEW.previous_candidate_id IS DISTINCT FROM OLD.previous_candidate_id OR NEW.requested_by IS DISTINCT FROM OLD.requested_by THEN
    RAISE EXCEPTION 'The person on a rehire request cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF OLD.requested_by = auth.uid() AND OLD.status = 'pending' AND NEW.status = 'cancelled'
     AND NEW.current_step_order = OLD.current_step_order THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' OR NOT public.current_user_can_action_rehire(OLD.id) THEN
    RAISE EXCEPTION 'This rehire request is waiting for its current approver. Only that step can decide.' USING ERRCODE = '42501';
  END IF;
  SELECT min(s.step_order) INTO next_step FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
   WHERE d.key = OLD.workflow_key AND s.is_active AND s.step_order > OLD.current_step_order;
  IF NEW.current_step_order IS DISTINCT FROM OLD.current_step_order AND NEW.current_step_order IS DISTINCT FROM next_step THEN
    RAISE EXCEPTION 'A rehire request goes to the next step only' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'completed' AND next_step IS NOT NULL THEN
    RAISE EXCEPTION 'Only the last step can complete a rehire' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS a1_rehire_requests_step_gate ON public.rehire_requests;
CREATE TRIGGER a1_rehire_requests_step_gate BEFORE INSERT OR UPDATE ON public.rehire_requests
  FOR EACH ROW EXECUTE FUNCTION public.rehire_requests_step_gate();

CREATE OR REPLACE FUNCTION public.document_reviewer_user_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  -- Same order as current_user_effective_permissions: the closest level with any Employees row decides.
  WITH lvl AS (
    SELECT c.id cid, o.sub_module_key, o.can_approve, CASE o.scope_type WHEN 'employee' THEN 1
             WHEN 'designation' THEN CASE WHEN o.department_id IS NULL THEN 3 ELSE 2 END ELSE 4 END lv
    FROM public.candidates c JOIN public.access_overrides o ON o.module_key = 'employees' AND (
         (o.scope_type = 'employee' AND o.scope_id = c.id)
      OR (o.scope_type = 'designation' AND o.scope_id = c.designation_id AND (o.department_id IS NULL OR o.department_id = c.department_id))
      OR (o.scope_type = 'department' AND o.scope_id = c.department_id))
    WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true)),
  best AS (SELECT cid, min(lv) lv FROM lvl GROUP BY cid)
  SELECT DISTINCT u.uid FROM public.candidates c
  LEFT JOIN best b ON b.cid = c.id
  CROSS JOIN LATERAL (SELECT public.get_user_id_by_candidate_id(c.id) uid) u
  WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
    AND (c.role_key IN ('admin','super_admin') OR coalesce(CASE WHEN b.cid IS NOT NULL
      THEN (SELECT bool_or(l.can_approve) FROM lvl l WHERE l.cid = c.id AND l.lv = b.lv AND l.sub_module_key = 'document_review')
      ELSE (SELECT bool_or(p.can_approve) FROM public.role_permissions p WHERE p.role_key = c.role_key
              AND p.module_key = 'employees' AND p.sub_module_key = 'document_review') END, false))
    AND u.uid IS NOT NULL;
$function$;

COMMIT;
