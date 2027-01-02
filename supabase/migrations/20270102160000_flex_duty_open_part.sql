-- A flexible duty that has just started is open (2-Jan-2027).
-- greatest(start, NULL) is the start, not NULL, so every live start was saved as a part that had already ended: no
-- regular end time, no "End duty or continue?" question, and the day closed by itself at 11:59 PM without a photo.

CREATE OR REPLACE FUNCTION public._flex_duty_open(_punch uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE p self_attendance_punches; e timestamptz;
BEGIN
  SELECT * INTO p FROM self_attendance_punches WHERE id = _punch;
  IF p.check_in_at IS NULL OR EXISTS (SELECT 1 FROM self_duty_days d WHERE d.punch_id = _punch) THEN RETURN; END IF;
  INSERT INTO self_duty_days (punch_id, candidate_id, punch_date) VALUES (p.id, p.candidate_id, p.punch_date);
  INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, start_lat, start_lng, start_accuracy, start_place, start_photo_path,
                               end_at, end_lat, end_lng, end_accuracy, end_place, end_photo_path)
  VALUES (p.id, p.candidate_id, p.punch_date, p.check_in_at, p.check_in_lat, p.check_in_lng, p.check_in_accuracy, p.check_in_place, p.check_in_photo_path,
          CASE WHEN p.check_out_at IS NOT NULL THEN greatest(p.check_in_at, p.check_out_at) END, p.check_out_lat, p.check_out_lng, p.check_out_accuracy, p.check_out_place, p.check_out_photo_path);
  e := _flex_regular_end(_punch);
  -- Ended before under the old rules: its hours after the regular end were already OT.
  UPDATE self_duty_days SET regular_end_at = e, ot_from = CASE WHEN p.check_out_at > e THEN e END,
         ot_confirmed_at = CASE WHEN p.check_out_at > e THEN p.check_out_at END WHERE punch_id = _punch;
END $function$;

CREATE OR REPLACE FUNCTION public.flex_duty_on_punch()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  e timestamptz; last_ self_duty_parts;
  system_ boolean := coalesce(current_setting('app.flex_duty', true), '') = 'on';
  manager_ boolean := auth.uid() IS NOT NULL AND current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM self_duty_days d WHERE d.punch_id = NEW.id) THEN
    -- A live start only: imports, old days and corrections stay as they are.
    IF NEW.check_in_at IS NOT NULL AND NEW.check_out_at IS NULL AND (TG_OP = 'INSERT' OR OLD.check_in_at IS NULL)
       AND NEW.punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND NEW.check_in_at BETWEEN now() - interval '10 minutes' AND now() + interval '1 minute'
       AND _flex_person(NEW.candidate_id) THEN PERFORM _flex_duty_open(NEW.id); END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NULL; END IF;
  IF NEW.check_in_at IS NULL THEN
    DELETE FROM self_duty_parts WHERE punch_id = NEW.id; DELETE FROM self_duty_days WHERE punch_id = NEW.id; RETURN NULL;
  END IF;
  IF OLD.check_in_at IS DISTINCT FROM NEW.check_in_at THEN -- a manager corrected the start
    DELETE FROM self_duty_parts WHERE punch_id = NEW.id AND end_at <= NEW.check_in_at;
    IF NOT EXISTS (SELECT 1 FROM self_duty_parts WHERE punch_id = NEW.id) THEN
      INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, end_at) VALUES (NEW.id, NEW.candidate_id, NEW.punch_date, NEW.check_in_at, CASE WHEN NEW.check_out_at IS NOT NULL THEN greatest(NEW.check_in_at, NEW.check_out_at) END);
    END IF;
    UPDATE self_duty_parts SET start_at = NEW.check_in_at WHERE id = (SELECT id FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at LIMIT 1);
  END IF;
  IF OLD.check_out_at IS DISTINCT FROM NEW.check_out_at THEN
    IF NEW.check_out_at IS NOT NULL THEN
      DELETE FROM self_duty_parts x WHERE x.punch_id = NEW.id AND x.start_at >= NEW.check_out_at
         AND EXISTS (SELECT 1 FROM self_duty_parts y WHERE y.punch_id = NEW.id AND y.start_at < x.start_at);
      SELECT * INTO last_ FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at DESC LIMIT 1;
      UPDATE self_duty_parts SET end_at = greatest(start_at, NEW.check_out_at), end_lat = NEW.check_out_lat, end_lng = NEW.check_out_lng,
             end_accuracy = NEW.check_out_accuracy, end_place = NEW.check_out_place, end_photo_path = NEW.check_out_photo_path WHERE id = last_.id;
    ELSIF NOT system_ THEN -- a manager opened the day again
      UPDATE self_duty_parts SET end_at = NULL WHERE id = (SELECT id FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at DESC LIMIT 1);
    END IF;
  END IF;
  e := _flex_regular_end(NEW.id);
  UPDATE self_duty_days d SET regular_end_at = e, asks = 0, last_ask_at = NULL, updated_at = now(),
         closed_reason = CASE WHEN system_ THEN d.closed_reason END,
         -- A time a manager wrote is confirmed; otherwise OT stays only where the person confirmed it.
         ot_from = CASE WHEN e IS NULL THEN NULL WHEN manager_ AND NEW.check_out_at > e THEN e WHEN d.ot_from IS NULL THEN NULL ELSE greatest(d.ot_from, e) END,
         ot_confirmed_at = CASE WHEN manager_ AND NEW.check_out_at > e THEN NEW.check_out_at ELSE d.ot_confirmed_at END
   WHERE d.punch_id = NEW.id;
  RETURN NULL;
END $function$;

-- Duties running right now: open again, with their end time. Ended and older days stay as they are.
UPDATE public.self_duty_parts x SET end_at = NULL
  FROM public.self_attendance_punches p
 WHERE p.id = x.punch_id AND p.check_out_at IS NULL AND p.punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
   AND x.end_at = x.start_at AND x.end_photo_path IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.self_duty_parts y WHERE y.punch_id = x.punch_id AND y.id <> x.id AND (y.start_at > x.start_at OR y.end_at IS NULL));
UPDATE public.self_duty_days d SET regular_end_at = public._flex_regular_end(d.punch_id), updated_at = now()
  FROM public.self_attendance_punches p
 WHERE p.id = d.punch_id AND p.check_out_at IS NULL AND p.punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND d.regular_end_at IS NULL;
