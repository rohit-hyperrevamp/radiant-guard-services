-- Descriptive employee boxes (family, body size, languages, documents, ID numbers printed on a payslip…)
-- never change an amount, so editing them no longer marks the person's finance months for recalculation.
-- Pay, site, post, state, dates and status still do.
DO $mig$
DECLARE def text := pg_get_functiondef('public.dirty_finance_totals'::regproc);
  old_list constant text := $a$ARRAY['updated_at','last_seen_at','last_location_at','latitude','longitude','photo_url','photo_thumb_url']$a$;
  new_list constant text := $a$ARRAY['updated_at','last_seen_at','last_location_at','latitude','longitude','photo_url','photo_thumb_url','physical_health','contacts','references','educations','experiences','languages','identification_proofs','documents','other_info','compliance','nominations','extra_curricular','criminal_history','emergency_contact_name','emergency_contact_relation','emergency_contact_mobile','aadhaar_image_url','aadhaar_back_image_url','pan_image_url','signature_url','email','religion','caste_category','birthplace','permanent_police_station','present_police_station','is_ex_service','pages_files_synced_at']$a$;
BEGIN
  IF position('''physical_health''' in def) > 0 THEN RETURN; END IF;
  IF (length(def) - length(replace(def, old_list, ''))) / length(old_list) <> 2 THEN
    RAISE EXCEPTION 'dirty_finance_totals does not look as expected';
  END IF;
  EXECUTE replace(def, old_list, new_list);
END $mig$;
