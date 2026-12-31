-- Client visit flow (owner 31-Dec): go to a client with directions, put a visit on hold, cancel or change it,
-- finish with photo + review + signature, managers told; urgent visits ring and are accepted or declined.
ALTER TABLE public.field_visit_plans
  ADD COLUMN IF NOT EXISTS request_id uuid REFERENCES public.field_visit_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text;
ALTER TABLE public.field_visit_plans DROP CONSTRAINT IF EXISTS field_visit_plans_status_check;
ALTER TABLE public.field_visit_plans ADD CONSTRAINT field_visit_plans_status_check
  CHECK (status IN ('planned','on_hold','checked_in','cancelled'));
-- Two kinds of visit: a regular visit (site_visit) ends with place, photo and feedback; a client meeting also needs
-- the rating, the name of the person met and their signature.
ALTER TABLE public.field_visit_requests ADD COLUMN IF NOT EXISTS decline_reason text,
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'site_visit' CHECK (purpose IN ('site_visit','client_meeting'));
ALTER TABLE public.field_visit_requests DROP CONSTRAINT IF EXISTS field_visit_requests_status_check;
ALTER TABLE public.field_visit_requests ADD CONSTRAINT field_visit_requests_status_check
  CHECK (status IN ('pending','acknowledged','in_progress','completed','cancelled','declined'));
-- cancelled_at: the officer was at the client but left before finishing (check_out_at closes it, no review).
ALTER TABLE public.field_visits
  ADD COLUMN IF NOT EXISTS hold_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text;
ALTER TABLE public.attendance_location_policies ADD COLUMN IF NOT EXISTS visit_signature_required boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public._visit_site(_unit uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT concat_ws(' — ', nullif(btrim(c.name), ''), nullif(btrim(u.name), '')) FROM public.units u LEFT JOIN public.customers c ON c.id = u.customer_id WHERE u.id = _unit $$;

-- The people a visit concerns: who sent it, the officer's manager, the site's operations manager. Each once, never the officer.
CREATE OR REPLACE FUNCTION public._visit_tell(_officer uuid, _unit uuid, _request uuid, _type text, _title text, _msg text, _visit uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT x.uid FROM (
      SELECT q.requested_by uid FROM public.field_visit_requests q WHERE q.id = _request
      UNION SELECT public.get_user_id_by_candidate(c.reports_to) FROM public.candidates c WHERE c.id = _officer AND c.reports_to IS NOT NULL
      UNION SELECT public.get_user_id_by_candidate(u.operations_manager_id) FROM public.units u WHERE u.id = _unit AND u.operations_manager_id IS NOT NULL) x
    WHERE x.uid IS NOT NULL AND x.uid IS DISTINCT FROM public.get_user_id_by_candidate(_officer) LOOP
    PERFORM public.transport_notify(r.uid, _type, _title, _msg, '/admin/field-sense/officer/' || _officer, 'field_visit', coalesce(_visit, _request)::text);
  END LOOP;
EXCEPTION WHEN others THEN RAISE WARNING 'visit notice: %', SQLERRM; -- a notice never stops the visit
END $$;

-- A manager sends an officer to a client.
CREATE OR REPLACE FUNCTION public.visit_request_send(_candidate uuid, _unit uuid, _priority text, _reason text, _purpose text DEFAULT 'site_visit')
RETURNS public.field_visit_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _row public.field_visit_requests; _user uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.guard_absence_access_allowed()
     OR NOT (public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('hr','leadership','admin','super_admin','operations_manager','vp_operations','control_center_head')
             OR coalesce(public.current_user_can_edit_organizations(), false)) THEN
    RAISE EXCEPTION 'Only a manager can send an officer to a client.' USING ERRCODE = '42501';
  END IF;
  IF _priority NOT IN ('emergency','high','normal') OR _priority IS NULL THEN RAISE EXCEPTION 'Choose how urgent it is'; END IF;
  IF _purpose IS NULL OR _purpose NOT IN ('site_visit','client_meeting') THEN RAISE EXCEPTION 'Choose regular visit or client meeting'; END IF;
  IF nullif(btrim(coalesce(_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Add a short reason for the visit'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = _candidate AND role_key = 'field_officer' AND status IN ('active','approved')) THEN
    RAISE EXCEPTION 'Choose an active field officer'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units WHERE id = _unit AND status = 'active') THEN RAISE EXCEPTION 'Choose an active client site'; END IF;
  -- Sending again replaces the one that was not answered yet.
  UPDATE public.field_visit_requests SET status = 'cancelled' WHERE candidate_id = _candidate AND unit_id = _unit AND status = 'pending';
  INSERT INTO public.field_visit_requests(candidate_id, unit_id, priority, reason, requested_by, purpose)
  VALUES (_candidate, _unit, _priority, btrim(_reason), auth.uid(), _purpose) RETURNING * INTO _row;
  _user := public.get_user_id_by_candidate(_candidate);
  PERFORM public.transport_notify(_user, 'own_visit_request',
    CASE _priority WHEN 'emergency' THEN 'Urgent' WHEN 'high' THEN 'Important' ELSE 'New' END || CASE _purpose WHEN 'client_meeting' THEN ' client meeting' ELSE ' client visit' END,
    public._visit_site(_unit) || ' — ' || _row.reason, '/admin/field-sense?visit=' || _row.id, 'field_visit_request', _row.id::text);
  RETURN _row;
END $$;

-- The officer's phone rings for every new request, also one sent from an older open page.
CREATE OR REPLACE FUNCTION public.ring_visit_request() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _user uuid := public.get_user_id_by_candidate(NEW.candidate_id);
BEGIN
  IF _user IS NOT NULL AND _user IS DISTINCT FROM auth.uid() THEN
    PERFORM public._transport_ring(_user,
      CASE NEW.priority WHEN 'emergency' THEN 'URGENT' ELSE 'New' END || CASE NEW.purpose WHEN 'client_meeting' THEN ' client meeting: please accept' ELSE ' client visit: please accept' END,
      public._visit_site(NEW.unit_id) || coalesce(' · ' || nullif(btrim(NEW.reason), ''), ''), '/admin/field-sense?visit=' || NEW.id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN RAISE WARNING 'ring visit: %', SQLERRM; RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_ring_visit_request ON public.field_visit_requests;
CREATE TRIGGER zz_ring_visit_request AFTER INSERT ON public.field_visit_requests FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION public.ring_visit_request();

-- Accept or decline. Accepting an urgent one puts the visit in progress on hold by itself; a normal one waits its turn.
-- Returns what was put on hold: {plan_id, waiting, held: {kind, id, site}}.
CREATE OR REPLACE FUNCTION public.visit_request_answer(_id uuid, _accept boolean, _reason text DEFAULT NULL, _lat numeric DEFAULT NULL, _lng numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _me uuid := public.current_user_candidate_id(); _day date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _q public.field_visit_requests; _v public.field_visits; _p public.field_visit_plans; _new uuid; _held jsonb; _wait boolean := false; _name text;
BEGIN
  IF _me IS NULL OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Sign in as the field officer' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('visit-flow:' || _me));
  SELECT * INTO _q FROM public.field_visit_requests WHERE id = _id FOR UPDATE;
  IF _q.id IS NULL OR _q.candidate_id IS DISTINCT FROM _me THEN RAISE EXCEPTION 'This visit is not yours'; END IF;
  IF _q.status <> 'pending' THEN RAISE EXCEPTION 'This visit was already answered or cancelled'; END IF;
  SELECT full_name INTO _name FROM public.candidates WHERE id = _me;
  IF NOT coalesce(_accept, false) THEN
    IF nullif(btrim(coalesce(_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Tell your manager why you cannot go'; END IF;
    UPDATE public.field_visit_requests SET status = 'declined', decline_reason = btrim(_reason), acknowledged_at = now() WHERE id = _id;
    PERFORM public._visit_tell(_me, _q.unit_id, _id, 'field_visit:declined', coalesce(_name, 'Officer') || ' cannot go to ' || public._visit_site(_q.unit_id), 'Reason: ' || btrim(_reason));
    RETURN jsonb_build_object('plan_id', NULL, 'waiting', false, 'held', NULL);
  END IF;

  SELECT * INTO _v FROM public.field_visits WHERE candidate_id = _me AND visit_date = _day AND check_out_at IS NULL AND hold_at IS NULL ORDER BY check_in_at DESC LIMIT 1;
  SELECT * INTO _p FROM public.field_visit_plans WHERE candidate_id = _me AND plan_date = _day AND status = 'planned' ORDER BY created_at DESC LIMIT 1;
  IF _v.id IS NOT NULL AND _v.unit_id = _q.unit_id THEN -- already standing there
    UPDATE public.field_visit_requests SET status = 'in_progress', acknowledged_at = now(), visit_id = _v.id WHERE id = _id;
    IF _q.purpose = 'client_meeting' AND _v.purpose IS DISTINCT FROM 'client_meeting' THEN
      PERFORM set_config('app.visit_change', 'on', true);
      UPDATE public.field_visits SET purpose = 'client_meeting' WHERE id = _v.id;
      PERFORM set_config('app.visit_change', '', true);
    END IF;
  ELSE
    IF _p.id IS NOT NULL AND _p.unit_id = _q.unit_id AND _p.request_id IS NULL THEN
      UPDATE public.field_visit_plans SET request_id = _id, purpose = _q.purpose WHERE id = _p.id RETURNING id INTO _new; -- already on the way there
    ELSE
      _wait := _q.priority = 'normal' AND (_v.id IS NOT NULL OR _p.id IS NOT NULL);
      IF NOT _wait AND _v.id IS NOT NULL THEN
        PERFORM set_config('app.visit_change', 'on', true);
        UPDATE public.field_visits SET hold_at = now() WHERE id = _v.id;
        PERFORM set_config('app.visit_change', '', true);
        _held := jsonb_build_object('kind', 'visit', 'id', _v.id, 'site', public._visit_site(_v.unit_id));
      ELSIF NOT _wait AND _p.id IS NOT NULL THEN
        UPDATE public.field_visit_plans SET status = 'on_hold' WHERE id = _p.id;
        _held := jsonb_build_object('kind', 'plan', 'id', _p.id, 'site', public._visit_site(_p.unit_id));
      END IF;
      INSERT INTO public.field_visit_plans(candidate_id, unit_id, plan_date, purpose, note, start_lat, start_lng, request_id, status)
      VALUES (_me, _q.unit_id, _day, _q.purpose, _q.reason, _lat, _lng, _id, CASE WHEN _wait THEN 'on_hold' ELSE 'planned' END) RETURNING id INTO _new;
    END IF;
    UPDATE public.field_visit_requests SET status = 'acknowledged', acknowledged_at = now() WHERE id = _id;
  END IF;
  PERFORM public._visit_tell(_me, _q.unit_id, _id, 'field_visit:accepted', coalesce(_name, 'Officer') || ' accepted the visit to ' || public._visit_site(_q.unit_id),
    CASE WHEN _wait THEN 'They will go after the visit they are on now.' WHEN _held IS NOT NULL THEN 'On hold for this: ' || (_held->>'site') ELSE 'They are on it now.' END);
  RETURN jsonb_build_object('plan_id', _new, 'waiting', _wait, 'held', _held);
END $$;

-- The officer changes their own visit: 'resume' one on hold, or 'cancel' one (on the way, at the client or on hold).
CREATE OR REPLACE FUNCTION public.visit_change(_kind text, _id uuid, _action text, _reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _me uuid := public.current_user_candidate_id(); _day date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _v public.field_visits; _p public.field_visit_plans; _q uuid; _unit uuid; _why text := nullif(btrim(coalesce(_reason, '')), ''); _name text;
BEGIN
  IF _me IS NULL OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Sign in as the field officer' USING ERRCODE = '42501'; END IF;
  IF _kind NOT IN ('plan','visit') OR _action NOT IN ('resume','cancel') OR _kind IS NULL OR _action IS NULL THEN RAISE EXCEPTION 'Unknown change'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('visit-flow:' || _me));
  IF _kind = 'plan' THEN
    SELECT * INTO _p FROM public.field_visit_plans WHERE id = _id AND candidate_id = _me AND status IN ('planned','on_hold') FOR UPDATE;
    IF _p.id IS NULL THEN RAISE EXCEPTION 'This visit is already closed'; END IF;
    _q := _p.request_id; _unit := _p.unit_id;
  ELSE
    SELECT * INTO _v FROM public.field_visits WHERE id = _id AND candidate_id = _me AND check_out_at IS NULL FOR UPDATE;
    IF _v.id IS NULL THEN RAISE EXCEPTION 'This visit is already closed'; END IF;
    _unit := _v.unit_id;
    SELECT id INTO _q FROM public.field_visit_requests WHERE visit_id = _id AND status = 'in_progress' LIMIT 1;
  END IF;

  IF _action = 'resume' THEN
    IF EXISTS (SELECT 1 FROM public.field_visits WHERE candidate_id = _me AND visit_date = _day AND check_out_at IS NULL AND hold_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.field_visit_plans WHERE candidate_id = _me AND plan_date = _day AND status = 'planned') THEN
      RAISE EXCEPTION 'Complete or cancel the visit you are on first.';
    END IF;
    IF _kind = 'plan' THEN UPDATE public.field_visit_plans SET status = 'planned' WHERE id = _id;
    ELSE
      PERFORM set_config('app.visit_change', 'on', true);
      UPDATE public.field_visits SET hold_at = NULL WHERE id = _id;
      PERFORM set_config('app.visit_change', '', true);
    END IF;
    RETURN;
  END IF;

  IF _why IS NULL AND (_kind = 'visit' OR _q IS NOT NULL) THEN RAISE EXCEPTION 'Tell your manager why you cancel this visit'; END IF;
  IF _kind = 'plan' THEN UPDATE public.field_visit_plans SET status = 'cancelled', cancel_reason = _why WHERE id = _id;
  ELSE
    PERFORM set_config('app.visit_change', 'on', true);
    UPDATE public.field_visits SET cancelled_at = now(), check_out_at = now(), cancel_reason = _why, hold_at = NULL WHERE id = _id;
    PERFORM set_config('app.visit_change', '', true);
  END IF;
  UPDATE public.field_visit_requests SET status = 'declined', decline_reason = _why WHERE id = _q AND status IN ('acknowledged','in_progress');
  IF _kind = 'visit' OR _q IS NOT NULL THEN
    SELECT full_name INTO _name FROM public.candidates WHERE id = _me;
    PERFORM public._visit_tell(_me, _unit, _q, 'field_visit:cancelled', coalesce(_name, 'Officer') || ' cancelled the visit to ' || public._visit_site(_unit), 'Reason: ' || _why, CASE WHEN _kind = 'visit' THEN _id END);
  END IF;
END $$;

-- Choosing a new client replaces the officer's own plan, never a visit a manager asked for.
CREATE OR REPLACE FUNCTION public.radar_plan_visit(_unit_id uuid, _purpose text, _note text DEFAULT NULL::text, _lat numeric DEFAULT NULL::numeric, _lng numeric DEFAULT NULL::numeric)
RETURNS field_visit_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _me uuid := public.current_user_candidate_id();
  _day date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _row public.field_visit_plans;
BEGIN
  IF auth.uid() IS NULL OR _me IS NULL THEN RAISE EXCEPTION 'Sign in as an employee to plan a visit' USING ERRCODE = '42501'; END IF;
  IF NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Your access is paused' USING ERRCODE = '42501'; END IF;
  IF _purpose IS NULL OR _purpose NOT IN ('site_visit','client_meeting','other') THEN RAISE EXCEPTION 'Choose why you are visiting'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units WHERE id = _unit_id) THEN RAISE EXCEPTION 'Client site not found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('visit-flow:' || _me));
  IF EXISTS (SELECT 1 FROM public.field_visit_plans WHERE candidate_id = _me AND plan_date = _day AND status = 'planned' AND request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Your manager asked for the visit you are on. Complete or cancel it first.';
  END IF;
  UPDATE public.field_visit_plans SET status = 'cancelled'
   WHERE candidate_id = _me AND plan_date = _day AND status = 'planned';
  INSERT INTO public.field_visit_plans(candidate_id, unit_id, plan_date, purpose, note, start_lat, start_lng)
  VALUES (_me, _unit_id, _day, _purpose, nullif(btrim(coalesce(_note, '')), ''), _lat, _lng)
  RETURNING * INTO _row;
  RETURN _row;
END $$;

-- Arriving closes the plan and moves the manager's request along.
CREATE OR REPLACE FUNCTION public.field_visit_link_plan() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
    UPDATE public.field_visit_requests SET status = 'in_progress', visit_id = NEW.id WHERE id = _plan.request_id AND status = 'acknowledged';
  END IF;
  RETURN NEW;
END $$;

-- Finished: the request is completed and the managers are told.
CREATE OR REPLACE FUNCTION public.field_visit_finished() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _q uuid; _name text;
BEGIN
  UPDATE public.field_visit_requests SET status = 'completed', completed_at = now()
   WHERE visit_id = NEW.id AND status IN ('pending','acknowledged','in_progress');
  SELECT id INTO _q FROM public.field_visit_requests WHERE visit_id = NEW.id ORDER BY created_at DESC LIMIT 1;
  SELECT full_name INTO _name FROM public.candidates WHERE id = NEW.candidate_id;
  PERFORM public._visit_tell(NEW.candidate_id, NEW.unit_id, _q, 'field_visit:completed', coalesce(_name, 'Officer') || CASE WHEN NEW.purpose = 'client_meeting' THEN ' completed the client meeting at ' ELSE ' completed the visit to ' END || public._visit_site(NEW.unit_id),
    concat_ws(' · ', 'Rating ' || NEW.customer_rating || '/5', CASE WHEN NEW.client_name IS NOT NULL THEN 'Met ' || NEW.client_name END, left(NEW.visit_notes, 140)), NEW.id);
  RETURN NULL;
EXCEPTION WHEN others THEN RAISE WARNING 'visit finished: %', SQLERRM; RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_field_visit_finished ON public.field_visits;
CREATE TRIGGER zz_field_visit_finished AFTER UPDATE ON public.field_visits FOR EACH ROW
  WHEN (OLD.check_out_at IS NULL AND NEW.check_out_at IS NOT NULL AND NEW.cancelled_at IS NULL) EXECUTE FUNCTION public.field_visit_finished();

-- Same proof rules as before, plus hold / cancel and the signature.
CREATE OR REPLACE FUNCTION public.field_visit_proof_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  _me uuid := public.current_user_candidate_id();
  _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _photo boolean; _sign boolean; _at_site boolean; _radius integer; _start boolean; _finish boolean;
  _lat double precision; _lng double precision; _acc double precision; _dist double precision; _limit double precision;
  u record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.candidate_id = _me AND NOT coalesce(public.is_admin_user(), false) THEN
      RAISE EXCEPTION 'A client visit cannot be deleted.' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF _me IS NULL OR _me IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.candidate_id ELSE NEW.candidate_id END) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.check_out_at IS NOT NULL THEN
      RETURN OLD; -- a finished visit stays as it was sent
    END IF;
    -- Hold and cancel only through visit_change / visit_request_answer.
    IF current_setting('app.visit_change', true) = 'on' THEN RETURN NEW; END IF;
    NEW.hold_at := OLD.hold_at; NEW.cancelled_at := OLD.cancelled_at; NEW.cancel_reason := OLD.cancel_reason;
    NEW.purpose := coalesce(OLD.purpose, NEW.purpose); -- a meeting cannot become a regular visit to skip the signature
    IF NEW.check_out_at IS NOT NULL AND OLD.hold_at IS NOT NULL THEN
      RAISE EXCEPTION 'This visit is on hold. Continue it first.' USING ERRCODE = 'P0001';
    END IF;
    NEW.candidate_id := OLD.candidate_id; NEW.unit_id := OLD.unit_id; NEW.visit_date := OLD.visit_date;
    NEW.visit_seq := OLD.visit_seq; NEW.check_in_at := OLD.check_in_at; NEW.check_in_lat := OLD.check_in_lat;
    NEW.check_in_lng := OLD.check_in_lng; NEW.check_in_accuracy := OLD.check_in_accuracy;
    NEW.distance_from_prev_m := OLD.distance_from_prev_m;
    _start := false;
  ELSE
    _start := true;
    NEW.check_out_at := NULL; NEW.hold_at := NULL; NEW.cancelled_at := NULL; NEW.cancel_reason := NULL;
  END IF;
  _finish := TG_OP = 'UPDATE' AND NEW.check_out_at IS NOT NULL;
  IF NOT _start AND NOT _finish THEN RETURN NEW; END IF;

  SELECT p.visit_photo_required, p.visit_checkout_at_site, p.radius_m, p.visit_signature_required INTO _photo, _at_site, _radius, _sign
    FROM public.attendance_location_policies p JOIN public.candidates c
      ON p.role_key = coalesce(nullif(btrim(c.role_key), ''), 'guard') WHERE c.id = _me;
  SELECT x.id, x.name, x.latitude::double precision lat, x.longitude::double precision lng INTO u
    FROM public.units x WHERE x.id = NEW.unit_id;
  _radius := public.site_radius_m(NEW.unit_id, coalesce(_radius, 300));

  IF _start THEN
    NEW.check_in_at := now(); NEW.visit_date := _today;
    IF NOT EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = _me AND p.check_in_at IS NOT NULL
                    AND p.check_out_at IS NULL AND p.punch_date >= _today - 1) THEN
      RAISE EXCEPTION 'Start duty first, then check in at the client.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.field_visits v WHERE v.candidate_id = _me AND v.visit_date = _today AND v.check_out_at IS NULL AND v.hold_at IS NULL) THEN
      RAISE EXCEPTION 'Finish your open client visit first.' USING ERRCODE = 'P0001';
    END IF;
    _lat := NEW.check_in_lat; _lng := NEW.check_in_lng; _acc := NEW.check_in_accuracy;
  ELSE
    NEW.check_out_at := now();
    IF nullif(btrim(coalesce(NEW.visit_notes, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Add your feedback to complete the visit.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.purpose = 'client_meeting' AND (NEW.customer_rating IS NULL OR nullif(btrim(coalesce(NEW.client_name, '')), '') IS NULL) THEN
      RAISE EXCEPTION 'Add the rating and the name of the person you met.' USING ERRCODE = 'P0001';
    END IF;
    IF coalesce(_photo, true) AND NOT public.own_photo_exists('field-visit-proofs', NEW.client_photo_url, _me) THEN
      RAISE EXCEPTION 'A photo at the site is required to finish the visit.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.purpose = 'client_meeting' AND coalesce(_sign, true) AND NOT public.own_photo_exists('field-visit-proofs', NEW.client_signature_url, _me) THEN
      RAISE EXCEPTION 'The signature of the person at the client is required to complete the visit.' USING ERRCODE = 'P0001';
    END IF;
    _lat := NEW.check_out_lat; _lng := NEW.check_out_lng; _acc := NEW.check_out_accuracy;
  END IF;

  IF _lat IS NULL OR _lng IS NULL THEN
    RAISE EXCEPTION 'Location is required. Turn on GPS and try again.' USING ERRCODE = 'P0001';
  END IF;
  IF u.lat IS NOT NULL AND u.lng IS NOT NULL AND (_start OR coalesce(_at_site, true)) THEN
    _dist := public.geo_distance_m(_lat, _lng, u.lat, u.lng);
    _limit := _radius + least(greatest(coalesce(_acc, 0), 0), 150); -- same allowance the app shows
    IF _dist > _limit THEN
      RAISE EXCEPTION 'You are % m from %. % within % m of the site.', round(_dist), u.name,
        CASE WHEN _start THEN 'Check in' ELSE 'Finish the visit' END, _radius USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION public.my_attendance_location_rule()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  _cid uuid := public.current_user_candidate_id();
  r record;
  p public.attendance_location_policies;
BEGIN
  IF _cid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.attendance_location_rule_for(_cid);
  SELECT * INTO p FROM public.attendance_location_policies x WHERE x.role_key = public.attendance_rule_key(_cid);
  RETURN jsonb_build_object(
    'mode', r.mode, 'radius_m', r.radius_m, 'capture_missing_coords', r.capture_missing_coords,
    'require_selfie', r.require_selfie, 'source', r.source,
    'visit_photo_required', coalesce(p.visit_photo_required, true),
    'visit_checkout_at_site', coalesce(p.visit_checkout_at_site, true),
    'visit_signature_required', coalesce(p.visit_signature_required, true),
    'shift_start', to_char(p.shift_start, 'HH24:MI'),
    'shift_end', to_char(p.shift_end, 'HH24:MI'),
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'latitude', x.latitude,
                        'longitude', x.longitude, 'isPrimary', x.is_primary, 'radiusM', public.site_radius_m(x.id, r.radius_m),
                        'onOfficeNetwork', (public.office_network_person(_cid) AND coalesce(public.ip_on_office_network(public.request_client_ip(), x.id), false))))
                       FROM public.attendance_location_units_for(_cid, r.mode) x), '[]'::jsonb));
END $fn$;

REVOKE ALL ON FUNCTION public._visit_site(uuid), public._visit_tell(uuid,uuid,uuid,text,text,text,uuid), public.ring_visit_request(), public.field_visit_finished() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.visit_request_send(uuid,uuid,text,text,text), public.visit_request_answer(uuid,boolean,text,numeric,numeric), public.visit_change(text,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visit_request_send(uuid,uuid,text,text,text), public.visit_request_answer(uuid,boolean,text,numeric,numeric), public.visit_change(text,uuid,text,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
