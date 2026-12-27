-- "Attendance approval needed" stayed unread for the other approvers after one of them approved or rejected the sheet.
-- It is now marked read in the same moment, like the other approval notices. Several sheets of one day are folded into one
-- notice ("3 attendance sheets to approve", fold_handoff_notice): the decided sheet leaves that count, and the notice is
-- read once no sheet is left. A sheet is known by its link (site + exact dates), as in the folding.
CREATE INDEX IF NOT EXISTS notifications_open_attendance_submitted_idx ON public.notifications (created_at)
  WHERE read_at IS NULL AND type = 'attendance_submitted';

CREATE OR REPLACE FUNCTION public.attendance_notice_sheet_done(_unit uuid, _start date, _end date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l text := '/admin/attendance/' || _unit || '?start=' || _start || '&end=' || _end; k text := left(md5(l), 8); r record; keys text[];
BEGIN
  UPDATE public.notifications SET read_at = now()
   WHERE type = 'attendance_submitted' AND read_at IS NULL AND link = l;
  FOR r IN SELECT id, entity_id FROM public.notifications
            WHERE type = 'attendance_submitted' AND read_at IS NULL AND entity_type = 'handoff_list'
              AND k = ANY (string_to_array(entity_id, ',')) ORDER BY id FOR UPDATE LOOP
    keys := array_remove(string_to_array(r.entity_id, ','), k);
    IF cardinality(keys) = 0 THEN
      UPDATE public.notifications SET read_at = now() WHERE id = r.id;
    ELSE
      UPDATE public.notifications SET entity_id = array_to_string(keys, ','), message = 'Tap to open the list.',
             title = cardinality(keys) || CASE WHEN cardinality(keys) = 1 THEN ' attendance sheet to approve' ELSE ' attendance sheets to approve' END
       WHERE id = r.id;
    END IF;
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.attendance_notice_sheet_done(uuid, date, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.attendance_clear_waiting_notices()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public.attendance_notice_sheet_done(NEW.unit_id, NEW.period_start, NEW.period_end);
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.attendance_clear_waiting_notices() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_clear_waiting_notices ON public.attendance_sheets;
CREATE TRIGGER zz_clear_waiting_notices AFTER UPDATE OF status ON public.attendance_sheets FOR EACH ROW
  WHEN (OLD.status = 'submitted' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.attendance_clear_waiting_notices();

-- Single notices of sheets already decided.
UPDATE public.notifications n SET read_at = now()
  FROM public.attendance_sheets s
 WHERE n.type = 'attendance_submitted' AND n.read_at IS NULL AND s.status <> 'submitted'
   AND n.link = '/admin/attendance/' || s.unit_id || '?start=' || s.period_start || '&end=' || s.period_end;
