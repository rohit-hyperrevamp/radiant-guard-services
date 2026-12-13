-- Case Desk review (13-Dec): one hearing-reminder job, following the Hearing Reminders page.
-- Before: two daily jobs ran (case-hearing-alerts at fixed 7/3/1/0 days, ignoring the on/off switch,
-- and legal-hearing-alerts following the page but ignoring the legal_cases::hearing_alerts switch),
-- so a person could get two reminders for the same hearing.
-- After: only legal-hearing-alerts runs; it uses the page's days + on/off and sends to the case owner,
-- the representative and everyone candidate_gets_case_hearing_alerts() allows (switch row wins, else Case Desk view).

CREATE OR REPLACE FUNCTION public.send_legal_hearing_alerts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer; _days integer[]; _on boolean;
BEGIN
  SELECT days_before, enabled INTO _days, _on FROM public.legal_hearing_alert_settings LIMIT 1;
  IF _days IS NULL THEN _days := '{7,3,1,0}'; END IF;
  IF _on IS FALSE THEN RETURN 0; END IF;
  WITH due AS (
    SELECT lc.id, lc.case_number, lc.title, lc.court_or_authority, lc.next_hearing_on, lc.next_hearing_time,
           lc.owner_id, lc.representative_id,
           (lc.next_hearing_on - (now() AT TIME ZONE 'Asia/Kolkata')::date) AS days_left
      FROM public.legal_cases lc
     WHERE lc.status <> 'closed' AND lc.next_hearing_on IS NOT NULL
       AND (lc.next_hearing_on - (now() AT TIME ZONE 'Asia/Kolkata')::date) = ANY(_days)
  ),
  people AS (
    SELECT c.id AS cid, au.id AS user_id
      FROM public.candidates c
      JOIN auth.users au ON au.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE COALESCE(c.status,'') = 'active'
  ),
  viewers AS (
    SELECT p.* FROM people p WHERE public.candidate_gets_case_hearing_alerts(p.cid)
  ),
  pairs AS (
    SELECT DISTINCT p.user_id, d.* FROM due d JOIN people p
      ON p.cid IN (d.owner_id, d.representative_id) OR p.cid IN (SELECT cid FROM viewers)
  ),
  ins AS (
    INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
    SELECT pr.user_id, 'legal_hearing:' || pr.days_left,
           CASE WHEN pr.days_left = 0 THEN 'Hearing today'
                WHEN pr.days_left = 1 THEN 'Hearing tomorrow'
                ELSE 'Hearing in ' || pr.days_left || ' days' END,
           COALESCE(pr.case_number || ' – ', '') || COALESCE(pr.title, 'Case')
             || COALESCE(' · ' || pr.court_or_authority, '')
             || ' · ' || to_char(pr.next_hearing_on, 'DD Mon YYYY')
             || COALESCE(' at ' || to_char(pr.next_hearing_time, 'HH12:MI AM'), ''),
           '/admin/cases?case=' || pr.id::text, 'legal_case', pr.id::text
      FROM pairs pr
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications x
                        WHERE x.user_id = pr.user_id AND x.entity_id = pr.id::text
                          AND x.type IN ('legal_hearing:' || pr.days_left, 'case_hearing:' || pr.days_left)
                          AND x.created_at > now() - interval '20 hours')
    RETURNING 1
  )
  SELECT count(*) INTO n FROM ins;
  RETURN n;
END $function$;

-- The older fixed-schedule job now simply runs the one rule above (kept callable for old callers).
CREATE OR REPLACE FUNCTION public.send_case_hearing_alerts()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ select public.send_legal_hearing_alerts() $function$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'case-hearing-alerts') THEN
    PERFORM cron.unschedule('case-hearing-alerts');
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.send_legal_hearing_alerts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_case_hearing_alerts() FROM PUBLIC, anon, authenticated;
