-- Hand-off notices (sheet submitted / payroll ready / invoice ready) came one per site: ~14,000 in two weeks for ~50 people.
-- While a person's notice of today is still unread, the next site is added to it: "12 payrolls ready", opening the list.
-- The first one of the day, and any after it is read, arrives (and rings the phone) exactly as before.
CREATE OR REPLACE FUNCTION public.fold_handoff_notice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.notifications; k text := left(md5(NEW.link), 8); keys text[]; c int; pe date; q text; base text; word text;
BEGIN
  SELECT * INTO r FROM public.notifications x
   WHERE x.user_id = NEW.user_id AND x.type = NEW.type AND x.read_at IS NULL
     AND x.created_at >= (now() AT TIME ZONE 'Asia/Kolkata')::date::timestamp AT TIME ZONE 'Asia/Kolkata'
   ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NEW; END IF;
  keys := CASE WHEN r.entity_type = 'handoff_list' THEN string_to_array(r.entity_id, ',') ELSE ARRAY[left(md5(r.link), 8)] END;
  IF k = ANY (keys) THEN
    UPDATE public.notifications SET created_at = now() WHERE id = r.id;
    RETURN NULL;
  END IF;
  keys := keys || k; c := cardinality(keys);
  -- The list opens on the pay month of the latest site.
  pe := substring(NEW.link FROM 'end=(\d{4}-\d{2}-\d{2})')::date;
  q := CASE WHEN pe IS NULL THEN '' ELSE '&month=' || (extract(month FROM pe)::int - 1) || '&year=' || extract(year FROM pe)::int END;
  base := CASE NEW.type WHEN 'attendance_submitted' THEN '/admin/attendance?dashboard=true&status=submitted'
            WHEN 'payroll_pending' THEN '/admin/payroll?dashboard=true&status=ready' ELSE '/admin/invoice?dashboard=true&status=ready' END;
  word := CASE NEW.type WHEN 'attendance_submitted' THEN ' attendance sheets to approve'
            WHEN 'payroll_pending' THEN ' payrolls ready to process' ELSE ' invoices ready to generate' END;
  UPDATE public.notifications SET title = c || word,
     message = 'Latest: ' || coalesce(nullif(substring(NEW.title FROM '— (.*)$'), ''), 'a site') || '. Tap to open the list.',
     link = base || q, entity_type = 'handoff_list', entity_id = array_to_string(keys, ','), actor_id = NEW.actor_id, created_at = now()
   WHERE id = r.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.fold_handoff_notice() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a1_fold_handoff_notice ON public.notifications;
CREATE TRIGGER a1_fold_handoff_notice BEFORE INSERT ON public.notifications FOR EACH ROW
  WHEN (NEW.type IN ('attendance_submitted', 'payroll_pending', 'invoice_pending') AND NEW.read_at IS NULL)
  EXECUTE FUNCTION public.fold_handoff_notice();
