-- Field travel tracking + fuel reimbursement.
--
--  * An officer starts a trip (bike / car / public transport / other) on his phone; GPS points are
--    sent in batches (fo_travel_add_points) so a closed app loses nothing. Manual entries (km + optional
--    odometer photo / receipt + note) are trips of kind 'manual'.
--  * Distance is recomputed here from the stored points with the same filter as src/lib/travel-distance.ts
--    (accuracy <= 100 m, jumps faster than 55 m/s dropped, steps under 25 m treated as GPS jitter).
--  * When the day ends (punch-out trigger, the "Send today's travel" button, or the nightly cron for
--    finished days) ONE claim per officer per day goes to Transport -> Fuel & Expenses as a Submitted
--    expense (expense_type 'field_travel', paid by 'Own'). Nothing is ever auto-approved: the transport
--    manager approves / rejects through transport_review_expenses as for every other expense.
--  * Money: km x per-km rate of the vehicle type from fo_travel_rates (set on the Fuel & Expenses page with
--    vehicles::expense_manager Edit). No rate = the claim goes with km only and a blank amount; the
--    manager sets the rate and presses "Apply rates" before approving. Rates are never invented here.
--  * Officers read/write only their own rows, through SECURITY DEFINER RPCs; reviewers read through
--    Access Control (vehicles module + expense_manager), never role names.

BEGIN;

-- 1 ── tables --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fo_travel_rates (
  vehicle_type text PRIMARY KEY CHECK (vehicle_type IN ('bike','car','public_transport','other')),
  rate_per_km numeric(8,2) CHECK (rate_per_km IS NULL OR (rate_per_km >= 0 AND rate_per_km <= 1000)),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One row per vehicle type, rate left blank: money is set by the transport team, never seeded.
INSERT INTO public.fo_travel_rates (vehicle_type) VALUES ('bike'), ('car'), ('public_transport'), ('other')
ON CONFLICT (vehicle_type) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.fo_travel_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  travel_date date NOT NULL,
  total_km numeric(10,2) NOT NULL DEFAULT 0,
  tracked_km numeric(10,2) NOT NULL DEFAULT 0,
  manual_km numeric(10,2) NOT NULL DEFAULT 0,
  trip_count integer NOT NULL DEFAULT 0,
  point_count integer NOT NULL DEFAULT 0,
  breakdown jsonb NOT NULL DEFAULT '[]'::jsonb,       -- [{vehicle_type, km, rate, amount}]
  amount numeric(12,2),                                -- NULL = a vehicle type has no rate (km only)
  expense_id uuid REFERENCES public.vehicle_fuel_entries(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'button' CHECK (source IN ('punch_out','button','nightly','reprice','update')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, travel_date)
);
CREATE INDEX IF NOT EXISTS fo_travel_claims_expense_idx ON public.fo_travel_claims (expense_id);

CREATE TABLE IF NOT EXISTS public.fo_travel_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  travel_date date NOT NULL,
  vehicle_type text NOT NULL CHECK (vehicle_type IN ('bike','car','public_transport','other')),
  kind text NOT NULL CHECK (kind IN ('tracked','manual')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  tracked_km numeric(10,3) NOT NULL DEFAULT 0,
  manual_km numeric(10,2) NOT NULL DEFAULT 0,
  point_count integer NOT NULL DEFAULT 0,
  proof_path text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  claim_id uuid REFERENCES public.fo_travel_claims(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fo_travel_trips_person_day_idx ON public.fo_travel_trips (candidate_id, travel_date);
CREATE UNIQUE INDEX IF NOT EXISTS fo_travel_trips_one_active ON public.fo_travel_trips (candidate_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS fo_travel_trips_unsent_idx ON public.fo_travel_trips (travel_date) WHERE claim_id IS NULL;

CREATE TABLE IF NOT EXISTS public.fo_travel_points (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trip_id uuid NOT NULL REFERENCES public.fo_travel_trips(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL,
  lat numeric(10,7) NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng numeric(10,7) NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy numeric(8,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, recorded_at)          -- a re-sent batch never doubles a point
);

DROP TRIGGER IF EXISTS set_updated_at ON public.fo_travel_trips;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.fo_travel_trips FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS set_updated_at ON public.fo_travel_claims;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.fo_travel_claims FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Travel claims are expenses without a company vehicle, paid by the person ('Own').
ALTER TABLE public.vehicle_fuel_entries ALTER COLUMN vehicle_id DROP NOT NULL;
CREATE OR REPLACE FUNCTION public.vehicle_expense_reimbursable(_mode text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT lower(coalesce(_mode,'')) IN ('cash','upi','own'); $$;

-- 2 ── access ----------------------------------------------------------------------------------------
-- Reviewer = Transport module access + Fuel & Expenses permission for the action (Access Control).
CREATE OR REPLACE FUNCTION public.fo_travel_is_reviewer(_action text DEFAULT 'view')
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_admin_user() OR (
    public.current_user_module_access('vehicles', CASE WHEN _action = 'view' THEN 'view' ELSE 'edit' END)
    AND public.current_user_has_permission('vehicles', 'expense_manager', _action)));
$$;
GRANT EXECUTE ON FUNCTION public.fo_travel_is_reviewer(text) TO authenticated;

ALTER TABLE public.fo_travel_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fo_travel_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fo_travel_trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fo_travel_points ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fo_travel_rates, public.fo_travel_claims, public.fo_travel_trips, public.fo_travel_points FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.fo_travel_rates, public.fo_travel_claims, public.fo_travel_trips, public.fo_travel_points FROM authenticated;
GRANT SELECT ON public.fo_travel_rates, public.fo_travel_claims, public.fo_travel_trips, public.fo_travel_points TO authenticated;
GRANT ALL ON public.fo_travel_rates, public.fo_travel_claims, public.fo_travel_trips, public.fo_travel_points TO service_role;

-- Rates are not secret (the officer sees his own amount); any signed-in active employee may read them.
DROP POLICY IF EXISTS fo_travel_rates_read ON public.fo_travel_rates;
CREATE POLICY fo_travel_rates_read ON public.fo_travel_rates FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS fo_travel_claims_read ON public.fo_travel_claims;
CREATE POLICY fo_travel_claims_read ON public.fo_travel_claims FOR SELECT TO authenticated USING (
  candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.fo_travel_is_reviewer('view')));
DROP POLICY IF EXISTS fo_travel_trips_read ON public.fo_travel_trips;
CREATE POLICY fo_travel_trips_read ON public.fo_travel_trips FOR SELECT TO authenticated USING (
  candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.fo_travel_is_reviewer('view')));
DROP POLICY IF EXISTS fo_travel_points_read ON public.fo_travel_points;
CREATE POLICY fo_travel_points_read ON public.fo_travel_points FOR SELECT TO authenticated USING (
  candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.fo_travel_is_reviewer('view')));

-- Rates are master data: same Access Control guard as the expense table; audit the important tables
-- (points are high-volume and stay out of the audit log).
DROP TRIGGER IF EXISTS rbac_guard ON public.fo_travel_rates;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.fo_travel_rates
  FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','expense_manager');
DROP TRIGGER IF EXISTS zz_audit ON public.fo_travel_rates;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.fo_travel_rates FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Field Travel');
DROP TRIGGER IF EXISTS zz_audit ON public.fo_travel_claims;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.fo_travel_claims FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Field Travel');
DROP TRIGGER IF EXISTS zz_audit ON public.fo_travel_trips;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.fo_travel_trips FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Field Travel');

-- 3 ── distance (same rule as src/lib/travel-distance.ts) ---------------------------------------------
CREATE OR REPLACE FUNCTION public.fo_travel_haversine_m(_lat1 float8, _lng1 float8, _lat2 float8, _lng2 float8)
RETURNS float8 LANGUAGE sql IMMUTABLE AS $$
  SELECT 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(_lat2 - _lat1) / 2), 2)
    + cos(radians(_lat1)) * cos(radians(_lat2)) * power(sin(radians(_lng2 - _lng1) / 2), 2))));
$$;

CREATE OR REPLACE FUNCTION public.fo_travel_track_km(_trip uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p record; have boolean := false; alat float8; alng float8; at_ timestamptz;
        d float8; dt float8; total float8 := 0; rejects int := 0;
BEGIN
  FOR p IN SELECT lat::float8 lat, lng::float8 lng, accuracy, recorded_at FROM fo_travel_points
           WHERE trip_id = _trip ORDER BY recorded_at LOOP
    CONTINUE WHEN p.accuracy IS NULL OR p.accuracy < 0 OR p.accuracy > 100;          -- poor fix
    IF NOT have THEN alat := p.lat; alng := p.lng; at_ := p.recorded_at; have := true; CONTINUE; END IF;
    dt := extract(epoch FROM p.recorded_at - at_);
    CONTINUE WHEN dt <= 0;
    d := public.fo_travel_haversine_m(alat, alng, p.lat, p.lng);
    IF d / dt > 55 THEN                                                              -- impossible jump
      rejects := rejects + 1;
      IF rejects >= 3 THEN alat := p.lat; alng := p.lng; at_ := p.recorded_at; rejects := 0; END IF;
      CONTINUE;
    END IF;
    rejects := 0;
    CONTINUE WHEN d < 25;                                                            -- standing still
    total := total + d; alat := p.lat; alng := p.lng; at_ := p.recorded_at;
  END LOOP;
  RETURN round((total / 1000)::numeric, 3);
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_track_km(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fo_travel_vehicle_label(_t text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _t WHEN 'bike' THEN 'Bike' WHEN 'car' THEN 'Car' WHEN 'public_transport' THEN 'Public transport' ELSE 'Other' END;
$$;

-- Recompute a trip's km/points; close it when _close (end = _at, else last point, else start).
CREATE OR REPLACE FUNCTION public.fo_travel_refresh_trip(_trip uuid, _close boolean, _at timestamptz DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE last_at timestamptz;
BEGIN
  SELECT max(recorded_at) INTO last_at FROM fo_travel_points WHERE trip_id = _trip;
  UPDATE fo_travel_trips SET
    tracked_km = public.fo_travel_track_km(_trip),
    point_count = (SELECT count(*) FROM fo_travel_points WHERE trip_id = _trip),
    status = CASE WHEN _close THEN 'ended' ELSE status END,
    ended_at = CASE WHEN _close AND status = 'active' THEN greatest(started_at, coalesce(_at, last_at, started_at)) ELSE ended_at END
  WHERE id = _trip AND kind = 'tracked';
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_refresh_trip(uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;

-- A day whose claim the transport team already decided is frozen.
CREATE OR REPLACE FUNCTION public.fo_travel_day_locked(_cid uuid, _date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM fo_travel_claims c JOIN vehicle_fuel_entries e ON e.id = c.expense_id
                 WHERE c.candidate_id = _cid AND c.travel_date = _date AND e.status <> 'submitted');
$$;
REVOKE ALL ON FUNCTION public.fo_travel_day_locked(uuid, date) FROM PUBLIC, anon, authenticated;

-- 4 ── the day's claim (internal) --------------------------------------------------------------------
-- Creates or refreshes the officer's ONE claim for the day and its Submitted expense. Never approves.
-- Returns the claim id (NULL when there is nothing to claim).
CREATE OR REPLACE FUNCTION public.fo_travel_submit_day_for(_cid uuid, _date date, _source text, _notify boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c fo_travel_claims; e_status text; tr record; br jsonb := '[]'::jsonb; v_rate numeric;
        tot numeric := 0; trk numeric := 0; man numeric := 0; pts int := 0; ntrips int := 0;
        amt numeric := 0; missing boolean := false; v_proof text; v_notes text; types text := '';
        eid uuid; created boolean := false; who text; u uuid; t record;
BEGIN
  IF _cid IS NULL OR _date IS NULL THEN RETURN NULL; END IF;
  FOR t IN SELECT id FROM fo_travel_trips WHERE candidate_id = _cid AND travel_date = _date AND status = 'active' LOOP
    PERFORM public.fo_travel_refresh_trip(t.id, true, NULL);
  END LOOP;

  SELECT * INTO c FROM fo_travel_claims WHERE candidate_id = _cid AND travel_date = _date FOR UPDATE;
  IF c.id IS NOT NULL AND c.expense_id IS NOT NULL THEN
    SELECT status INTO e_status FROM vehicle_fuel_entries WHERE id = c.expense_id;
    IF e_status IS NOT NULL AND e_status <> 'submitted' THEN RETURN c.id; END IF;   -- already decided
  END IF;

  FOR tr IN
    SELECT vehicle_type,
      round(sum(CASE WHEN kind = 'manual' THEN manual_km ELSE tracked_km END), 2) km,
      round(sum(CASE WHEN kind = 'tracked' THEN tracked_km ELSE 0 END), 2) trk,
      round(sum(CASE WHEN kind = 'manual' THEN manual_km ELSE 0 END), 2) man,
      sum(point_count)::int pts, count(*)::int n
    FROM fo_travel_trips WHERE candidate_id = _cid AND travel_date = _date AND status = 'ended'
    GROUP BY vehicle_type ORDER BY vehicle_type
  LOOP
    ntrips := ntrips + tr.n; pts := pts + tr.pts;
    CONTINUE WHEN coalesce(tr.km, 0) <= 0;
    v_rate := NULL;
    SELECT r.rate_per_km INTO v_rate FROM fo_travel_rates r WHERE r.vehicle_type = tr.vehicle_type;
    IF v_rate IS NULL THEN missing := true; ELSE amt := amt + round(tr.km * v_rate, 2); END IF;
    br := br || jsonb_build_array(jsonb_build_object('vehicle_type', tr.vehicle_type, 'km', tr.km, 'rate', v_rate,
      'amount', CASE WHEN v_rate IS NULL THEN NULL ELSE round(tr.km * v_rate, 2) END));
    tot := tot + tr.km; trk := trk + tr.trk; man := man + tr.man;
    types := types || CASE WHEN types = '' THEN '' ELSE ', ' END || public.fo_travel_vehicle_label(tr.vehicle_type) || ' ' || tr.km || ' km';
  END LOOP;

  IF tot <= 0 THEN
    -- Nothing left to claim (e.g. the only manual entry was removed): withdraw a still-waiting claim.
    IF c.id IS NOT NULL THEN
      PERFORM set_config('app.transport_self_service', 'on', true);
      IF c.expense_id IS NOT NULL THEN DELETE FROM vehicle_fuel_entries WHERE id = c.expense_id AND status = 'submitted'; END IF;
      DELETE FROM fo_travel_claims WHERE id = c.id;
      PERFORM set_config('app.transport_self_service', 'off', true);
    END IF;
    RETURN NULL;
  END IF;

  SELECT nullif(string_agg(nullif(note, ''), ' · ' ORDER BY started_at), ''),
         (array_agg(proof_path ORDER BY started_at) FILTER (WHERE proof_path <> ''))[1]
    INTO v_notes, v_proof
  FROM fo_travel_trips WHERE candidate_id = _cid AND travel_date = _date AND status = 'ended' AND kind = 'manual';

  INSERT INTO fo_travel_claims AS x (candidate_id, travel_date, total_km, tracked_km, manual_km, trip_count, point_count,
                                     breakdown, amount, source, submitted_at)
  VALUES (_cid, _date, tot, trk, man, ntrips, pts, br, CASE WHEN missing THEN NULL ELSE amt END,
          CASE WHEN _source IN ('punch_out','button','nightly','reprice','update') THEN _source ELSE 'update' END, now())
  ON CONFLICT (candidate_id, travel_date) DO UPDATE SET
    total_km = EXCLUDED.total_km, tracked_km = EXCLUDED.tracked_km, manual_km = EXCLUDED.manual_km,
    trip_count = EXCLUDED.trip_count, point_count = EXCLUDED.point_count, breakdown = EXCLUDED.breakdown,
    amount = EXCLUDED.amount, source = EXCLUDED.source
  RETURNING * INTO c;

  PERFORM set_config('app.transport_self_service', 'on', true);
  eid := NULL;
  IF c.expense_id IS NOT NULL THEN
    UPDATE vehicle_fuel_entries SET amount = coalesce(c.amount, 0),
      description = left('Field travel · ' || tot || ' km · ' || types, 300),
      notes = left(coalesce(v_notes, ''), 500), receipt_photo_url = coalesce(v_proof, '')
    WHERE id = c.expense_id AND status = 'submitted' RETURNING id INTO eid;
  END IF;
  IF eid IS NULL THEN
    INSERT INTO vehicle_fuel_entries (vehicle_id, entry_date, entry_time, expense_type, fuel_type, odometer_km, quantity, rate,
      amount, payment_mode, location_text, receipt_photo_url, description, notes, tags, submitted_by, status, source)
    VALUES (NULL, _date, (now() AT TIME ZONE 'Asia/Kolkata')::time, 'field_travel', '', 0, 0, 0,
      coalesce(c.amount, 0), 'Own', '', coalesce(v_proof, ''), left('Field travel · ' || tot || ' km · ' || types, 300),
      left(coalesce(v_notes, ''), 500), '{}', _cid, 'submitted', 'field_travel')
    RETURNING id INTO eid;
    UPDATE fo_travel_claims SET expense_id = eid, submitted_at = now() WHERE id = c.id;
    created := true;
  END IF;
  PERFORM set_config('app.transport_self_service', 'off', true);

  UPDATE fo_travel_trips SET claim_id = c.id
  WHERE candidate_id = _cid AND travel_date = _date AND status = 'ended' AND claim_id IS DISTINCT FROM c.id;

  IF created AND _notify THEN
    SELECT full_name INTO who FROM candidates WHERE id = _cid;
    FOR u IN SELECT public.transport_manager_user_ids(_cid) LOOP
      PERFORM public.transport_notify(u, 'vehicles_expense_travel_submitted', 'Travel claim to review',
        coalesce(who, 'Field officer') || ' · ' || to_char(_date, 'DD Mon') || ' · ' || tot || ' km'
          || CASE WHEN missing THEN ' · rate not set' ELSE ' · ₹' || to_char(amt, 'FM99,99,99,990.00') END,
        '/admin/vehicles/expense-manager?status=submitted&id=' || eid, 'vehicle_expense', eid::text);
    END LOOP;
  END IF;
  RETURN c.id;
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_submit_day_for(uuid, date, text, boolean) FROM PUBLIC, anon, authenticated;

-- 5 ── officer RPCs (own rows only) ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fo_travel_me()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id();
BEGIN
  IF auth.uid() IS NULL OR me IS NULL OR NOT public.is_current_employee_active() THEN
    RAISE EXCEPTION 'Sign in again to record travel' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_me() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fo_travel_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

-- Points: [{t: iso time, lat, lng, acc}] — at most 500 per call; duplicates ignored.
CREATE OR REPLACE FUNCTION public.fo_travel_store_points(_trip fo_travel_trips, _points jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _points IS NULL OR jsonb_typeof(_points) <> 'array' OR jsonb_array_length(_points) = 0 THEN RETURN; END IF;
  IF jsonb_array_length(_points) > 500 THEN RAISE EXCEPTION 'Too many points in one batch'; END IF;
  INSERT INTO fo_travel_points (trip_id, candidate_id, recorded_at, lat, lng, accuracy)
  SELECT _trip.id, _trip.candidate_id, x.t, round(x.lat, 7), round(x.lng, 7), round(x.acc, 2)
  FROM (SELECT (p->>'t')::timestamptz t, (p->>'lat')::numeric lat, (p->>'lng')::numeric lng, nullif(p->>'acc', '')::numeric acc
        FROM jsonb_array_elements(_points) p) x
  WHERE x.t IS NOT NULL AND x.lat BETWEEN -90 AND 90 AND x.lng BETWEEN -180 AND 180
    AND x.t >= _trip.started_at - interval '1 minute' AND x.t <= now() + interval '5 minutes'
    AND (_trip.ended_at IS NULL OR x.t <= _trip.ended_at + interval '1 minute')
  ON CONFLICT (trip_id, recorded_at) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_store_points(fo_travel_trips, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fo_travel_start(_vehicle_type text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); today date := public.fo_travel_today(); t fo_travel_trips; new_id uuid;
BEGIN
  IF coalesce(_vehicle_type, '') NOT IN ('bike','car','public_transport','other') THEN RAISE EXCEPTION 'Choose how you are travelling'; END IF;
  SELECT * INTO t FROM fo_travel_trips WHERE candidate_id = me AND status = 'active' FOR UPDATE;
  IF t.id IS NOT NULL THEN
    IF t.travel_date = today THEN RETURN t.id; END IF;
    -- A trip left running from an earlier day: close it and send that day.
    PERFORM public.fo_travel_submit_day_for(me, t.travel_date, 'nightly', true);
  END IF;
  IF public.fo_travel_day_locked(me, today) THEN
    RAISE EXCEPTION 'Today''s travel claim was already reviewed by the transport team';
  END IF;
  INSERT INTO fo_travel_trips (candidate_id, travel_date, vehicle_type, kind, status, started_at)
  VALUES (me, today, _vehicle_type, 'tracked', 'active', now()) RETURNING id INTO new_id;
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION public.fo_travel_add_points(_trip uuid, _points jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); t fo_travel_trips;
BEGIN
  SELECT * INTO t FROM fo_travel_trips WHERE id = _trip AND candidate_id = me AND kind = 'tracked' FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Trip not found'; END IF;
  IF public.fo_travel_day_locked(me, t.travel_date) THEN
    RETURN jsonb_build_object('status', 'locked', 'km', t.tracked_km, 'points', t.point_count);
  END IF;
  PERFORM public.fo_travel_store_points(t, _points);
  PERFORM public.fo_travel_refresh_trip(t.id, false, NULL);
  -- Late points for a trip already closed by punch-out: keep the waiting claim in step.
  IF t.status = 'ended' AND EXISTS (SELECT 1 FROM fo_travel_claims WHERE candidate_id = me AND travel_date = t.travel_date) THEN
    PERFORM public.fo_travel_submit_day_for(me, t.travel_date, 'update', false);
  END IF;
  SELECT * INTO t FROM fo_travel_trips WHERE id = _trip;
  RETURN jsonb_build_object('status', t.status, 'km', t.tracked_km, 'points', t.point_count);
END $$;

CREATE OR REPLACE FUNCTION public.fo_travel_stop(_trip uuid, _points jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); t fo_travel_trips;
BEGIN
  SELECT * INTO t FROM fo_travel_trips WHERE id = _trip AND candidate_id = me AND kind = 'tracked' FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Trip not found'; END IF;
  IF NOT public.fo_travel_day_locked(me, t.travel_date) THEN
    PERFORM public.fo_travel_store_points(t, _points);
    PERFORM public.fo_travel_refresh_trip(t.id, true, now());
    IF EXISTS (SELECT 1 FROM fo_travel_claims WHERE candidate_id = me AND travel_date = t.travel_date) THEN
      PERFORM public.fo_travel_submit_day_for(me, t.travel_date, 'update', false);
    END IF;
  END IF;
  SELECT * INTO t FROM fo_travel_trips WHERE id = _trip;
  RETURN jsonb_build_object('status', t.status, 'km', t.tracked_km, 'points', t.point_count);
END $$;

-- Manual entry for today: km (0.1–500), vehicle type, optional proof (own upload in transport-files) and note.
CREATE OR REPLACE FUNCTION public.fo_travel_add_manual(_e jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); today date := public.fo_travel_today();
        km numeric := round(nullif(_e->>'km', '')::numeric, 2); vt text := coalesce(_e->>'vehicle_type', '');
        own text := 'people/' || coalesce(auth.uid()::text, '-') || '/'; proof text := coalesce(_e->>'proof_path', '');
        new_id uuid;
BEGIN
  IF vt NOT IN ('bike','car','public_transport','other') THEN RAISE EXCEPTION 'Choose how you travelled'; END IF;
  IF km IS NULL OR km < 0.1 OR km > 500 THEN RAISE EXCEPTION 'Enter the kilometres travelled (up to 500)'; END IF;
  IF proof <> '' AND left(proof, length(own)) <> own THEN proof := ''; END IF;
  IF public.fo_travel_day_locked(me, today) THEN RAISE EXCEPTION 'Today''s travel claim was already reviewed by the transport team'; END IF;
  INSERT INTO fo_travel_trips (candidate_id, travel_date, vehicle_type, kind, status, started_at, ended_at, manual_km, proof_path, note)
  VALUES (me, today, vt, 'manual', 'ended', now(), now(), km, proof, left(trim(coalesce(_e->>'note', '')), 300))
  RETURNING id INTO new_id;
  IF EXISTS (SELECT 1 FROM fo_travel_claims WHERE candidate_id = me AND travel_date = today) THEN
    PERFORM public.fo_travel_submit_day_for(me, today, 'update', false);
  END IF;
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION public.fo_travel_remove_manual(_trip uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); t fo_travel_trips;
BEGIN
  SELECT * INTO t FROM fo_travel_trips WHERE id = _trip AND candidate_id = me AND kind = 'manual' FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF public.fo_travel_day_locked(me, t.travel_date) THEN RAISE EXCEPTION 'This day was already reviewed by the transport team'; END IF;
  DELETE FROM fo_travel_trips WHERE id = t.id;
  IF EXISTS (SELECT 1 FROM fo_travel_claims WHERE candidate_id = me AND travel_date = t.travel_date) THEN
    PERFORM public.fo_travel_submit_day_for(me, t.travel_date, 'update', false);
  END IF;
END $$;

-- "Send today's travel": stops a running trip and submits the day.
CREATE OR REPLACE FUNCTION public.fo_travel_submit_day(_date date DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); d date := coalesce(_date, public.fo_travel_today()); id_ uuid;
BEGIN
  IF d > public.fo_travel_today() OR d < public.fo_travel_today() - 7 THEN RAISE EXCEPTION 'Only the last 7 days can be sent'; END IF;
  id_ := public.fo_travel_submit_day_for(me, d, 'button', true);
  IF id_ IS NULL THEN RAISE EXCEPTION 'No travel recorded for this day'; END IF;
  RETURN id_;
END $$;

-- Today's card: trips, the claim with its review state, and the rates.
CREATE OR REPLACE FUNCTION public.fo_travel_my_day(_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.fo_travel_me(); d date := coalesce(_date, public.fo_travel_today());
BEGIN
  RETURN jsonb_build_object(
    'date', d,
    'active', (SELECT to_jsonb(t) FROM fo_travel_trips t WHERE t.candidate_id = me AND t.status = 'active' LIMIT 1),
    'trips', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.started_at) FROM fo_travel_trips t
                       WHERE t.candidate_id = me AND t.travel_date = d), '[]'::jsonb),
    'claim', (SELECT to_jsonb(c) || jsonb_build_object('status', e.status, 'reject_reason', e.reject_reason,
                       'reimbursed_on', e.reimbursed_on)
              FROM fo_travel_claims c LEFT JOIN vehicle_fuel_entries e ON e.id = c.expense_id
              WHERE c.candidate_id = me AND c.travel_date = d),
    'rates', coalesce((SELECT jsonb_object_agg(vehicle_type, rate_per_km) FROM fo_travel_rates), '{}'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['fo_travel_start(text)', 'fo_travel_add_points(uuid,jsonb)', 'fo_travel_stop(uuid,jsonb)',
    'fo_travel_add_manual(jsonb)', 'fo_travel_remove_manual(uuid)', 'fo_travel_submit_day(date)', 'fo_travel_my_day(date)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

-- 6 ── transport team RPCs ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fo_travel_set_rate(_vehicle_type text, _rate numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.fo_travel_is_reviewer('edit') THEN RAISE EXCEPTION 'You cannot change travel rates' USING ERRCODE = '42501'; END IF;
  IF coalesce(_vehicle_type, '') NOT IN ('bike','car','public_transport','other') THEN RAISE EXCEPTION 'Unknown vehicle type'; END IF;
  IF _rate IS NOT NULL AND (_rate < 0 OR _rate > 1000) THEN RAISE EXCEPTION 'Enter a rate between 0 and 1000 per km'; END IF;
  INSERT INTO fo_travel_rates (vehicle_type, rate_per_km, updated_by, updated_at) VALUES (_vehicle_type, round(_rate, 2), auth.uid(), now())
  ON CONFLICT (vehicle_type) DO UPDATE SET rate_per_km = EXCLUDED.rate_per_km, updated_by = EXCLUDED.updated_by, updated_at = now();
END $$;

-- Recalculate a waiting claim with today's rates (after a rate was set). Approved/rejected claims stay as decided.
CREATE OR REPLACE FUNCTION public.fo_travel_reprice_claim(_expense uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c fo_travel_claims;
BEGIN
  IF NOT public.fo_travel_is_reviewer('edit') THEN RAISE EXCEPTION 'You cannot review travel claims' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM fo_travel_claims WHERE expense_id = _expense;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Travel claim not found'; END IF;
  IF public.fo_travel_day_locked(c.candidate_id, c.travel_date) THEN RAISE EXCEPTION 'This claim was already reviewed'; END IF;
  PERFORM public.fo_travel_submit_day_for(c.candidate_id, c.travel_date, 'reprice', false);
  SELECT * INTO c FROM fo_travel_claims WHERE expense_id = _expense;
  RETURN jsonb_build_object('amount', c.amount, 'total_km', c.total_km, 'breakdown', c.breakdown);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['fo_travel_set_rate(text,numeric)', 'fo_travel_reprice_claim(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

-- Review path: transport_review_expenses as before, plus (a) a travel claim without an amount cannot be
-- approved until a rate is applied, (b) the officer's notice names the travel day and km.
CREATE OR REPLACE FUNCTION public.transport_review_expenses(_ids uuid[], _action text, _reason text DEFAULT '',
  _paid_on date DEFAULT NULL, _mode text DEFAULT '', _ref text DEFAULT '')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := public.current_user_candidate_id(); r record; n integer := 0; u uuid; label text; tc fo_travel_claims; who text;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','expense_manager','edit')) THEN
  RAISE EXCEPTION 'You cannot review vehicle expenses' USING ERRCODE='42501';
 END IF;
 IF _action NOT IN ('approve','reject','reimburse') THEN RAISE EXCEPTION 'Unknown action'; END IF;
 IF _action='reject' AND length(trim(coalesce(_reason,''))) < 3 THEN RAISE EXCEPTION 'Write why it is rejected — the driver will see it'; END IF;
 IF _action='reimburse' AND trim(coalesce(_mode,''))='' THEN RAISE EXCEPTION 'Choose how the money was paid back'; END IF;
 FOR r IN SELECT e.*, v.vehicle_number FROM vehicle_fuel_entries e LEFT JOIN vehicles v ON v.id=e.vehicle_id
          WHERE e.id = ANY(_ids) FOR UPDATE OF e LOOP
  CONTINUE WHEN r.submitted_by IS NOT NULL AND r.submitted_by = me AND NOT public.is_admin_user();
  tc := NULL;
  IF r.expense_type = 'field_travel' THEN SELECT * INTO tc FROM fo_travel_claims WHERE expense_id = r.id; END IF;
  IF _action='approve' AND tc.id IS NOT NULL AND tc.amount IS NULL AND r.status IN ('submitted','rejected') THEN
   SELECT full_name INTO who FROM candidates WHERE id = r.submitted_by;
   RAISE EXCEPTION 'The travel claim of % (% km, %) has no per-km rate yet. Set it under Travel rates, press "Apply rates", then approve.',
     coalesce(who,'the officer'), tc.total_km, to_char(tc.travel_date,'DD Mon');
  END IF;
  IF _action='approve' AND r.status IN ('submitted','rejected') THEN
   UPDATE vehicle_fuel_entries SET status='approved', reviewed_by=auth.uid(), reviewed_at=now(), reject_reason='' WHERE id=r.id;
  ELSIF _action='reject' AND r.status IN ('submitted','approved') THEN
   UPDATE vehicle_fuel_entries SET status='rejected', reviewed_by=auth.uid(), reviewed_at=now(), reject_reason=left(trim(_reason),300) WHERE id=r.id;
  ELSIF _action='reimburse' AND r.status='approved' AND public.vehicle_expense_reimbursable(r.payment_mode) THEN
   UPDATE vehicle_fuel_entries SET status='reimbursed', reimbursed_on=coalesce(_paid_on,(now() AT TIME ZONE 'Asia/Kolkata')::date),
     reimbursed_mode=trim(_mode), reimbursed_ref=left(trim(coalesce(_ref,'')),120), reimbursed_by=auth.uid() WHERE id=r.id;
  ELSE CONTINUE;
  END IF;
  n := n + 1;
  IF r.submitted_by IS NOT NULL THEN
   label := CASE WHEN tc.id IS NOT NULL
     THEN 'Travel ' || to_char(tc.travel_date,'DD Mon') || ' · ' || tc.total_km || ' km · ₹' || to_char(r.amount,'FM99,99,99,990.00')
     ELSE initcap(r.expense_type) || ' ₹' || to_char(r.amount,'FM99,99,99,990.00') || ' · ' || coalesce(r.vehicle_number,'') || ' · ' || to_char(r.entry_date,'DD Mon') END;
   u := public.get_user_id_by_candidate(r.submitted_by);
   PERFORM public.transport_notify(u, 'driver_expense_' || _action,
     CASE _action WHEN 'approve' THEN 'Expense approved' WHEN 'reject' THEN 'Expense rejected' ELSE 'Money paid back' END,
     label || CASE _action WHEN 'reject' THEN ' — ' || trim(_reason) WHEN 'reimburse' THEN ' — paid by ' || trim(_mode) ELSE '' END,
     CASE WHEN tc.id IS NOT NULL THEN '/admin/field-dashboard' ELSE '/admin/dashboard?driver=expenses&id=' || r.id END,
     'vehicle_expense', r.id::text);
  END IF;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.transport_review_expenses(uuid[],text,text,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_review_expenses(uuid[],text,text,date,text,text) TO authenticated;

-- 7 ── end of duty: punch-out submits the day; nightly fallback ----------------------------------------
CREATE OR REPLACE FUNCTION public.fo_travel_on_checkout()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM fo_travel_trips WHERE candidate_id = NEW.candidate_id AND travel_date = NEW.punch_date) THEN
    BEGIN
      PERFORM public.fo_travel_submit_day_for(NEW.candidate_id, NEW.punch_date, 'punch_out', true);
    EXCEPTION WHEN others THEN
      RAISE WARNING 'fo travel submit on checkout failed: %', SQLERRM;   -- never blocks the punch-out
    END;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_on_checkout() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_fo_travel_submit_on_checkout ON public.self_attendance_punches;
CREATE TRIGGER zz_fo_travel_submit_on_checkout AFTER UPDATE OF check_out_at ON public.self_attendance_punches
  FOR EACH ROW WHEN (OLD.check_out_at IS NULL AND NEW.check_out_at IS NOT NULL)
  EXECUTE FUNCTION public.fo_travel_on_checkout();

-- Every finished day (before today, IST) with travel not yet in a claim; trips left running are closed
-- at their last point. Only submits — never approves.
CREATE OR REPLACE FUNCTION public.fo_travel_nightly_submit()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT DISTINCT candidate_id, travel_date FROM fo_travel_trips
           WHERE travel_date < public.fo_travel_today() AND (claim_id IS NULL OR status = 'active') LOOP
    BEGIN
      IF NOT public.fo_travel_day_locked(r.candidate_id, r.travel_date) THEN
        IF public.fo_travel_submit_day_for(r.candidate_id, r.travel_date, 'nightly', true) IS NOT NULL THEN n := n + 1; END IF;
      ELSE
        UPDATE fo_travel_trips SET status = 'ended', ended_at = coalesce(ended_at, started_at)
        WHERE candidate_id = r.candidate_id AND travel_date = r.travel_date AND status = 'active';
      END IF;
    EXCEPTION WHEN others THEN
      RAISE WARNING 'fo travel nightly submit failed for % %: %', r.candidate_id, r.travel_date, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.fo_travel_nightly_submit() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('fo-travel-nightly-submit') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'fo-travel-nightly-submit');
  PERFORM cron.schedule('fo-travel-nightly-submit', '15 19 * * *', 'SELECT public.fo_travel_nightly_submit()');  -- 00:45 IST
END $$;

-- 8 ── pending tracker -------------------------------------------------------------------------------
-- Names of the transport managers a claim waits on (same people transport_manager_user_ids notifies).
CREATE OR REPLACE FUNCTION public.fo_travel_manager_names(_cid uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH mine AS (SELECT DISTINCT manager_id FROM transport_team_members WHERE driver_id = _cid),
  pick AS (SELECT manager_id FROM mine
           UNION SELECT DISTINCT t.manager_id FROM transport_team_members t WHERE NOT EXISTS (SELECT 1 FROM mine))
  SELECT coalesce(nullif(ARRAY(SELECT m.full_name FROM pick p JOIN candidates m ON m.id = p.manager_id
                                 AND m.is_enabled AND m.status IN ('active','approved') ORDER BY m.full_name LIMIT 5), '{}'),
                  ARRAY['Transport team']);
$$;
REVOKE ALL ON FUNCTION public.fo_travel_manager_names(uuid) FROM PUBLIC, anon, authenticated;

-- Dashboard "My pending": travel claims waiting for the signed-in reviewer's decision (same gate as
-- transport_review_expenses; never his own claim). They are vehicle_fuel_entries rows with
-- expense_type 'field_travel', so a generic "expenses to review" count that reads that table already
-- includes them — exclude expense_type 'field_travel' there if both are shown.
CREATE OR REPLACE FUNCTION public.my_travel_claims_to_review()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() IS NOT NULL AND (public.is_admin_user() OR public.current_user_has_permission('vehicles','expense_manager','edit'))
    THEN (SELECT count(*)::int FROM fo_travel_claims c JOIN vehicle_fuel_entries e ON e.id = c.expense_id AND e.status = 'submitted'
          WHERE c.candidate_id IS DISTINCT FROM public.current_user_candidate_id())
    ELSE 0 END;
$$;
REVOKE ALL ON FUNCTION public.my_travel_claims_to_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_travel_claims_to_review() TO authenticated;

-- Full definition = 20261212090000 + documents row (20261212100000) + sales deal link (20261212140200)
-- + travel claims: reviewers see "N travel claims to review"; the officer sees each of his waiting claims.
CREATE OR REPLACE FUNCTION public.pending_overview()
RETURNS TABLE(kind text, id uuid, title text, workflow text, step text, waiting_on text[], waiting_count int,
              since timestamptz, link text, mine_to_act boolean, requested_by_me boolean, can_nudge boolean, last_nudged_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); all_ boolean := public.current_user_sees_all_approvals();
        hiring boolean := public.current_user_sees_hiring();
        travel_reviewer boolean := public.fo_travel_is_reviewer('edit');
BEGIN
  IF NOT (public.is_current_employee_active() OR public.is_admin_user()) THEN RETURN; END IF;
  RETURN QUERY
  WITH a AS (
    SELECT r.*, st.id step_id, st.name step_name, d.name wf_name,
      (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged') nudged
    FROM public.approval_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    LEFT JOIN public.workflow_steps st ON st.workflow_id = d.id AND st.step_order = r.current_step
    WHERE r.status = 'pending')
  SELECT 'approval'::text, a.id, a.title, a.wf_name, a.step_name,
    ARRAY(SELECT c.full_name FROM public.candidates c WHERE c.id IN (SELECT public.workflow_step_approver_ids(a.workflow_key, a.current_step)) ORDER BY c.full_name LIMIT 5),
    (SELECT count(*)::int FROM public.workflow_step_approver_ids(a.workflow_key, a.current_step)),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = a.id AND e.action IN ('submitted','approved')), a.created_at),
    CASE a.workflow_key WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || a.entity_id WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || a.entity_id ELSE '/admin/approvals?request=' || a.id END,
    coalesce(public.workflow_step_matches(a.step_id, me), false) AND a.requested_by IS DISTINCT FROM me,
    a.requested_by = me,
    (a.requested_by = me OR all_ OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding'))),
    a.nudged
  FROM a
  WHERE all_ OR a.requested_by = me OR coalesce(public.workflow_step_matches(a.step_id, me), false)
     OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding'))
  UNION ALL
  SELECT 'interview'::text, i.id,
    c.full_name || ' · Round ' || i.round_no || ' (' || i.round_name || ')',
    'Interview', CASE WHEN i.response = 'declined' THEN 'Declined — reassign' WHEN i.scheduled_at < now() THEN 'Feedback due'
                      WHEN i.response = 'pending' THEN 'Awaiting confirmation' ELSE 'Confirmed' END,
    ARRAY[(SELECT x.full_name FROM public.candidates x WHERE x.id = i.interviewer_id)], 1,
    CASE WHEN i.scheduled_at < now() THEN i.scheduled_at ELSE coalesce(i.responded_at, i.created_at) END,
    '/admin/hr/recruitment/candidates/' || i.candidate_id,
    i.interviewer_id = me, i.created_by = auth.uid(),
    (all_ OR public.current_user_can_recruit()) AND i.response <> 'declined',
    i.last_nudged_at
  FROM public.rec_interviews i JOIN public.rec_candidates c ON c.id = i.candidate_id
  WHERE i.status = 'scheduled' AND (i.response <> 'accepted' OR i.scheduled_at < now())
    AND (all_ OR public.current_user_can_recruit() OR i.interviewer_id = me)
  UNION ALL
  SELECT 'rehire'::text, rr.id, 'Rehire · ' || rr.full_name || coalesce(' (' || rr.request_number || ')', ''),
    'Rehire approval', ws.name,
    ARRAY(SELECT c.full_name FROM public.candidates c WHERE c.id IN (SELECT public.workflow_step_approver_ids('rehire', rr.current_step_order)) ORDER BY c.full_name LIMIT 5),
    (SELECT count(*)::int FROM public.workflow_step_approver_ids('rehire', rr.current_step_order)),
    rr.updated_at, '/admin/hr/joiners?rehire=' || rr.id,
    coalesce(public.current_user_can_action_rehire(rr.id), false), rr.requested_by = auth.uid(),
    all_ OR hiring OR rr.requested_by = auth.uid(), NULL::timestamptz
  FROM public.rehire_requests rr
  LEFT JOIN public.workflow_definitions d ON d.key = coalesce(rr.workflow_key, 'rehire')
  LEFT JOIN public.workflow_steps ws ON ws.workflow_id = d.id AND ws.step_order = rr.current_step_order
  WHERE rr.status = 'pending' AND (all_ OR hiring OR rr.requested_by = auth.uid() OR coalesce(public.current_user_can_action_rehire(rr.id), false))
  UNION ALL
  SELECT 'documents'::text, '00000000-0000-0000-0000-000000000000'::uuid,
    q.n || CASE WHEN q.n = 1 THEN ' document or detail to verify' ELSE ' documents or details to verify' END,
    'Employee documents', 'Verify'::text, ARRAY[]::text[], 0, q.oldest, '/admin/hr/recruitment/documents'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(d.created_at) oldest FROM public.document_review_items() d) q
  WHERE q.n > 0
  UNION ALL
  SELECT 'travel'::text, '00000000-0000-0000-0000-000000000001'::uuid,
    tq.n || CASE WHEN tq.n = 1 THEN ' field travel claim to review' ELSE ' field travel claims to review' END,
    'Fuel & Expenses', 'Review'::text, ARRAY[]::text[], 0, tq.oldest, '/admin/vehicles/expense-manager?status=submitted'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(tc.submitted_at) oldest
        FROM public.fo_travel_claims tc JOIN public.vehicle_fuel_entries te ON te.id = tc.expense_id AND te.status = 'submitted'
        WHERE travel_reviewer AND tc.candidate_id IS DISTINCT FROM me) tq
  WHERE tq.n > 0
  UNION ALL
  SELECT 'travel'::text, tc.id,
    'Travel claim · ' || to_char(tc.travel_date, 'DD Mon') || ' · ' || tc.total_km || ' km',
    'Field travel', 'Transport review'::text, public.fo_travel_manager_names(tc.candidate_id),
    cardinality(public.fo_travel_manager_names(tc.candidate_id)), tc.submitted_at, '/admin/field-dashboard'::text,
    false, true, false, NULL::timestamptz
  FROM public.fo_travel_claims tc JOIN public.vehicle_fuel_entries te ON te.id = tc.expense_id AND te.status = 'submitted'
  WHERE tc.candidate_id = me
  ORDER BY 8 ASC;
END $$;
GRANT EXECUTE ON FUNCTION public.pending_overview() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
