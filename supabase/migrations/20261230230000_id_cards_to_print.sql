-- ID cards to print: every new joiner is listed for the recruiter of their side as soon as the onboarding starts.
-- Approved + photo, designation and joining date there = ready. Marking printed is logged and tells the person to collect it.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.id_card_prints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  printed_at timestamptz NOT NULL DEFAULT now(),
  printed_by uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  told boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS id_card_prints_person ON public.id_card_prints (candidate_id, printed_at DESC);
ALTER TABLE public.id_card_prints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.id_card_prints FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.id_card_prints TO authenticated;
GRANT ALL ON public.id_card_prints TO service_role;
DROP POLICY IF EXISTS id_card_prints_read ON public.id_card_prints;
CREATE POLICY id_card_prints_read ON public.id_card_prints FOR SELECT TO authenticated USING ((SELECT public.current_user_can_recruit()));
DROP POLICY IF EXISTS staff_data_gate ON public.id_card_prints;
CREATE POLICY staff_data_gate ON public.id_card_prints AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.current_user_is_backoffice()));
DROP TRIGGER IF EXISTS zz_audit ON public.id_card_prints;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.id_card_prints FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Recruitment');

-- What is printed on the card; the photo by its file, not its signed link. A later change means the card needs a new print.
CREATE OR REPLACE FUNCTION public._id_card_details(c public.candidates)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('name', trim(coalesce(c.full_name, '')), 'code', c.employee_code, 'designation', c.designation_id,
    'joined', c.preferred_joining_date, 'blood', coalesce(nullif(c.physical_health ->> 'blood_group', ''), c.other_info ->> 'blood_group', ''),
    'photo', split_part(coalesce(c.photo_url, ''), '?', 1));
$function$;
REVOKE ALL ON FUNCTION public._id_card_details(public.candidates) FROM PUBLIC, anon, authenticated;

-- Everyone still being onboarded, everyone who joined since cards are followed here (1 Dec 2026) and everyone printed here.
-- Older employees already have a card: they come up when searched.
CREATE OR REPLACE FUNCTION public._id_card_rows(_everyone boolean)
 RETURNS TABLE(id uuid, full_name text, code text, mobile text, designation text, site text, joined date, blood text, photo_url text, thumb text,
   staff boolean, missing text[], printed_at timestamptz, printed_by uuid, told boolean, changed boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH last AS (SELECT DISTINCT ON (p.candidate_id) p.* FROM public.id_card_prints p ORDER BY p.candidate_id, p.printed_at DESC)
  SELECT c.id, trim(c.full_name), coalesce(nullif(c.employee_code, ''), c.candidate_code), c.mobile, d.name, concat_ws(' · ', u.code, u.name), c.preferred_joining_date,
    coalesce(nullif(c.physical_health ->> 'blood_group', ''), c.other_info ->> 'blood_group', ''), c.photo_url, c.photo_thumb_url, coalesce(c.non_billable, false),
    array_remove(ARRAY[
      CASE WHEN c.status = 'pending' THEN 'approval' END,
      CASE WHEN coalesce(c.photo_url, '') = '' THEN 'photo' END,
      CASE WHEN d.name IS NULL THEN 'designation' END,
      CASE WHEN c.preferred_joining_date IS NULL THEN 'joining_date' END,
      CASE WHEN c.status <> 'pending' AND (coalesce(c.employee_code, '') = '' OR c.employee_code ~* '^TEMP') THEN 'employee_id' END], NULL),
    l.printed_at, l.printed_by, l.told, l.id IS NOT NULL AND l.details IS DISTINCT FROM public._id_card_details(c)
  FROM public.candidates c
  LEFT JOIN last l ON l.candidate_id = c.id
  LEFT JOIN public.designations d ON d.id = c.designation_id
  LEFT JOIN public.units u ON u.id = c.unit_id
  WHERE c.status IN ('pending', 'approved', 'active') AND coalesce(c.is_enabled, true) AND NOT coalesce(c.is_disabled, false)
    AND (_everyone OR l.id IS NOT NULL OR c.status <> 'active' OR c.preferred_joining_date >= DATE '2026-12-01');
$function$;
REVOKE ALL ON FUNCTION public._id_card_rows(boolean) FROM PUBLIC, anon, authenticated;

-- One page of the list with the tab counts. A recruiter with one side sees that side only.
CREATE OR REPLACE FUNCTION public.id_card_list(_tab text DEFAULT 'ready', _search text[] DEFAULT '{}', _limit int DEFAULT 50, _offset int DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE side text; words text[] := ARRAY(SELECT lower(w) FROM unnest(coalesce(_search, '{}')) w WHERE trim(w) <> ''); res jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_can_recruit() OR NOT public.current_user_is_backoffice() THEN RAISE EXCEPTION 'Not allowed' USING errcode = '42501'; END IF;
  side := public.current_user_hiring_side();
  WITH r AS MATERIALIZED (
    SELECT x.*, CASE WHEN x.printed_at IS NOT NULL AND NOT x.changed THEN 'printed' WHEN cardinality(x.missing) > 0 THEN 'waiting' ELSE 'ready' END AS tab
    FROM public._id_card_rows(cardinality(words) > 0) x
    WHERE (side IS NULL OR x.staff = (side = 'non_billable'))
      AND NOT EXISTS (SELECT 1 FROM unnest(words) w WHERE position(w IN lower(concat_ws(' ', x.full_name, x.code, x.mobile, x.designation, x.site))) = 0)),
  pg AS (SELECT r.* FROM r WHERE r.tab = _tab
    ORDER BY CASE WHEN _tab = 'printed' THEN r.printed_at END DESC NULLS LAST, r.joined DESC NULLS LAST, r.full_name, r.id LIMIT least(greatest(_limit, 1), 200) OFFSET greatest(_offset, 0))
  SELECT jsonb_build_object(
    'counts', jsonb_build_object('ready', (SELECT count(*) FROM r WHERE tab = 'ready'), 'waiting', (SELECT count(*) FROM r WHERE tab = 'waiting'), 'printed', (SELECT count(*) FROM r WHERE tab = 'printed')),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(pg) || jsonb_build_object('printed_by', (SELECT c.full_name FROM auth.users a JOIN public.candidates c ON a.email = 'phone-' || c.mobile || '@radiantguard.local'
       WHERE a.id = pg.printed_by AND c.status = 'active' LIMIT 1)) ORDER BY CASE WHEN _tab = 'printed' THEN pg.printed_at END DESC NULLS LAST, pg.joined DESC NULLS LAST, pg.full_name, pg.id) FROM pg), '[]'::jsonb)) INTO res;
  RETURN res;
END $function$;

-- "The cards came out right": logs the print and tells each person once that the card can be collected.
CREATE OR REPLACE FUNCTION public.id_card_mark_printed(_people uuid[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE side text; ids uuid[]; n int; reached int; phones int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_module_access('recruitment', 'edit') OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Not allowed' USING errcode = '42501'; END IF;
  IF cardinality(coalesce(_people, '{}')) = 0 OR cardinality(_people) > 200 THEN RAISE EXCEPTION 'Choose 1 to 200 cards'; END IF;
  side := public.current_user_hiring_side();
  PERFORM pg_advisory_xact_lock(hashtext('id-card-prints'));
  -- Only cards that are complete, of this recruiter's side; a double click prints and tells nobody twice.
  SELECT array_agg(x.id) INTO ids FROM public._id_card_rows(true) x
   WHERE x.id = ANY (_people) AND cardinality(x.missing) = 0 AND (side IS NULL OR x.staff = (side = 'non_billable'))
     AND (x.printed_at IS NULL OR x.printed_at < now() - interval '2 minutes');
  IF ids IS NULL THEN RETURN jsonb_build_object('printed', 0, 'told', 0, 'phones', 0); END IF;
  WITH who AS (SELECT DISTINCT ON (c.id) c.id AS cid, a.id AS uid FROM public.candidates c JOIN auth.users a ON a.email = 'phone-' || c.mobile || '@radiantguard.local' WHERE c.id = ANY (ids) AND c.mobile <> ''),
  ins AS (INSERT INTO public.id_card_prints (candidate_id, printed_by, details, told)
    SELECT c.id, auth.uid(), public._id_card_details(c), EXISTS (SELECT 1 FROM who WHERE who.cid = c.id) FROM public.candidates c WHERE c.id = ANY (ids) RETURNING 1),
  bell AS (INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT uid, auth.uid(), 'own_id_card', 'Your ID card is ready', 'Your Radiant ID card is printed. Please collect it from the HR team.', '/admin/profile', 'candidates', cid::text FROM who RETURNING 1),
  push AS (INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm)
    SELECT uid, 'Your ID card is ready', 'It is printed. Please collect it from the HR team.', '/admin/profile', false FROM who
     WHERE EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = who.uid) RETURNING 1)
  SELECT (SELECT count(*) FROM ins), (SELECT count(*) FROM bell), (SELECT count(*) FROM push) INTO n, reached, phones;
  RETURN jsonb_build_object('printed', n, 'told', reached, 'phones', phones);
END $function$;

REVOKE ALL ON FUNCTION public.id_card_list(text, text[], int, int), public.id_card_mark_printed(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.id_card_list(text, text[], int, int), public.id_card_mark_printed(uuid[]) TO authenticated, service_role;
