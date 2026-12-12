-- Radar visit flow: a field officer picks a client, says "I want to meet" (purpose), travels,
-- checks in and finishes with feedback. Managers read the same rows on the Radar overview.
--   * field_visits gains purpose / outcome / next_step (feedback beside the existing notes,
--     rating, client name, photo and signature). field_visit_history keeps capturing every
--     change through retain_field_visit_history (to_jsonb), so no change is needed there.
--   * field_visit_plans holds the "I want to meet" step (planned → checked_in | cancelled).
--     Writes go only through radar_plan_visit / radar_cancel_plan and the field_visits insert
--     trigger; reads follow the same rule as field_visits (own rows, or Radar view access).

ALTER TABLE public.field_visits
  ADD COLUMN IF NOT EXISTS purpose text,
  ADD COLUMN IF NOT EXISTS outcome text,
  ADD COLUMN IF NOT EXISTS next_step text;

ALTER TABLE public.field_visits DROP CONSTRAINT IF EXISTS field_visits_purpose_check;
ALTER TABLE public.field_visits ADD CONSTRAINT field_visits_purpose_check
  CHECK (purpose IS NULL OR purpose IN ('site_visit','client_meeting','other'));
ALTER TABLE public.field_visits DROP CONSTRAINT IF EXISTS field_visits_outcome_check;
ALTER TABLE public.field_visits ADD CONSTRAINT field_visits_outcome_check
  CHECK (outcome IS NULL OR outcome IN ('positive','neutral','follow_up','issue'));

CREATE TABLE IF NOT EXISTS public.field_visit_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  plan_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  purpose text NOT NULL DEFAULT 'site_visit' CHECK (purpose IN ('site_visit','client_meeting','other')),
  note text,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','checked_in','cancelled')),
  start_lat numeric(10,7),
  start_lng numeric(10,7),
  visit_id uuid REFERENCES public.field_visits(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS field_visit_plans_candidate_date_idx ON public.field_visit_plans(candidate_id, plan_date, status);
CREATE INDEX IF NOT EXISTS field_visit_plans_date_idx ON public.field_visit_plans(plan_date);

ALTER TABLE public.field_visit_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_visit_plans FROM anon, authenticated;
GRANT SELECT ON public.field_visit_plans TO authenticated;
GRANT ALL ON public.field_visit_plans TO service_role;

DROP POLICY IF EXISTS field_visit_plans_read ON public.field_visit_plans;
CREATE POLICY field_visit_plans_read ON public.field_visit_plans FOR SELECT TO authenticated USING (
  (select public.guard_absence_access_allowed())
  AND (candidate_id = (select public.current_user_candidate_id())
       OR (select public.is_admin_user())
       OR (select public.current_user_can_view_radar()))
);

DROP TRIGGER IF EXISTS field_visit_plans_set_updated_at ON public.field_visit_plans;
CREATE TRIGGER field_visit_plans_set_updated_at BEFORE UPDATE ON public.field_visit_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS zz_audit ON public.field_visit_plans;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.field_visit_plans
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Radar Visit Plans');

-- "I want to meet": one open plan per officer per day; a new plan replaces the previous one.
CREATE OR REPLACE FUNCTION public.radar_plan_visit(_unit_id uuid, _purpose text, _note text DEFAULT NULL, _lat numeric DEFAULT NULL, _lng numeric DEFAULT NULL)
RETURNS public.field_visit_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _me uuid := public.current_user_candidate_id();
  _day date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _row public.field_visit_plans;
BEGIN
  IF auth.uid() IS NULL OR _me IS NULL THEN RAISE EXCEPTION 'Sign in as an employee to plan a visit' USING ERRCODE = '42501'; END IF;
  IF NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Your access is paused' USING ERRCODE = '42501'; END IF;
  IF _purpose IS NULL OR _purpose NOT IN ('site_visit','client_meeting','other') THEN RAISE EXCEPTION 'Choose why you are visiting'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units WHERE id = _unit_id) THEN RAISE EXCEPTION 'Client site not found'; END IF;
  UPDATE public.field_visit_plans SET status = 'cancelled'
   WHERE candidate_id = _me AND plan_date = _day AND status = 'planned';
  INSERT INTO public.field_visit_plans(candidate_id, unit_id, plan_date, purpose, note, start_lat, start_lng)
  VALUES (_me, _unit_id, _day, _purpose, nullif(btrim(coalesce(_note, '')), ''), _lat, _lng)
  RETURNING * INTO _row;
  RETURN _row;
END $$;

CREATE OR REPLACE FUNCTION public.radar_cancel_plan(_plan_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  UPDATE public.field_visit_plans SET status = 'cancelled'
   WHERE id = _plan_id AND candidate_id = public.current_user_candidate_id() AND status = 'planned';
END $$;

-- Checking in at the planned site closes the plan and links it to the visit (no browser write).
CREATE OR REPLACE FUNCTION public.field_visit_link_plan()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _plan public.field_visit_plans;
BEGIN
  SELECT * INTO _plan FROM public.field_visit_plans
   WHERE candidate_id = NEW.candidate_id AND plan_date = NEW.visit_date AND status = 'planned' AND unit_id = NEW.unit_id
   ORDER BY created_at DESC LIMIT 1;
  IF _plan.id IS NULL THEN RETURN NEW; END IF;
  IF TG_WHEN = 'BEFORE' THEN
    -- The visit carries the planned purpose when the check-in did not send one.
    NEW.purpose := coalesce(NEW.purpose, _plan.purpose);
  ELSE
    UPDATE public.field_visit_plans SET status = 'checked_in', visit_id = NEW.id WHERE id = _plan.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS field_visit_plan_purpose ON public.field_visits;
CREATE TRIGGER field_visit_plan_purpose BEFORE INSERT ON public.field_visits
  FOR EACH ROW EXECUTE FUNCTION public.field_visit_link_plan();
DROP TRIGGER IF EXISTS field_visit_link_plan ON public.field_visits;
CREATE TRIGGER field_visit_link_plan AFTER INSERT ON public.field_visits
  FOR EACH ROW EXECUTE FUNCTION public.field_visit_link_plan();

REVOKE ALL ON FUNCTION public.radar_plan_visit(uuid, text, text, numeric, numeric), public.radar_cancel_plan(uuid), public.field_visit_link_plan() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.field_visit_link_plan() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.radar_plan_visit(uuid, text, text, numeric, numeric), public.radar_cancel_plan(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
