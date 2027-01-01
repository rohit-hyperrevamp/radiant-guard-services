-- After the two-person test (control room + field officer):
-- 1. A duty that is already over today cannot be asked for.
-- 2. A temporary client of a deployment never asks for the weekly client meeting; the regular client does.
DO $$
DECLARE f text; i int; fn oid;
  edits text[][] := ARRAY[
    ARRAY['deployment_request', 'IF length(_msg) < 3 THEN RAISE EXCEPTION ''Write a short message''; END IF;', 'IF _from = today AND (_p ->> ''end'')::time > (_p ->> ''start'')::time AND (_p ->> ''end'')::time <= (now() AT TIME ZONE ''Asia/Kolkata'')::time THEN RAISE EXCEPTION ''This duty time is already over today. Change the first day or the time.''; END IF;
  IF length(_msg) < 3 THEN RAISE EXCEPTION ''Write a short message''; END IF;'],
    ARRAY['_client_meetings_due', 'JOIN public.units u ON u.id = s.unit_id LEFT JOIN', 'JOIN public.units u ON u.id = s.unit_id AND u.temporary_of IS NULL LEFT JOIN'],
    ARRAY['my_client_meetings', 'm.last_at, coalesce(m.n, 0), coalesce(m.n, 0) = 0', 'm.last_at, coalesce(m.n, 0), coalesce(m.n, 0) = 0 AND u.temporary_of IS NULL'],
    ARRAY['my_client_meetings', 'ORDER BY coalesce(m.n, 0) = 0 DESC', 'ORDER BY (coalesce(m.n, 0) = 0 AND u.temporary_of IS NULL) DESC']];
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT p.oid INTO STRICT fn FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = edits[i][1];
    f := pg_get_functiondef(fn);
    CONTINUE WHEN position(edits[i][3] IN f) > 0; -- already in place
    IF (length(f) - length(replace(f, edits[i][2], ''))) <> length(edits[i][2]) THEN RAISE EXCEPTION 'Text not found once in %: %', edits[i][1], edits[i][2]; END IF;
    EXECUTE replace(f, edits[i][2], edits[i][3]);
  END LOOP;
END $$;
