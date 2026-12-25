-- Profile → "Change my login code". Same store, hash, lock and people rule as 20261225090000 / 20261225190000:
-- only while the login method is "code"; the Super Admin (who signs in separately) is never offered it.
-- Lengths: 4 or 6 digits (the lengths the login screen knows), never shorter than the office setting.
CREATE OR REPLACE FUNCTION public.my_login_code_info()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN s.method = 'code' AND p.id IS NOT NULL
              THEN jsonb_build_object('can_change', true, 'length', coalesce(l.code_length, s.code_length),
                     'lengths', to_jsonb(ARRAY(SELECT n FROM unnest(ARRAY[4, 6, 8]) n WHERE n >= s.code_length AND (n <= 6 OR s.code_length = 8))),
                     'own', l.candidate_id IS NOT NULL, 'set_at', l.set_at)
              ELSE jsonb_build_object('can_change', false) END
    FROM public.login_code_settings s
    LEFT JOIN LATERAL (SELECT public._login_code_person(public.current_user_mobile()) AS id) p ON true
    LEFT JOIN public.login_codes l ON l.candidate_id = p.id;
$$;

-- Returns {status: ok | wrong (left) | locked | off}. A wrong current code is returned, never raised, so the try is counted.
CREATE OR REPLACE FUNCTION public.change_my_login_code(_current text, _new text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE _mobile text := public.current_user_mobile(); _id uuid; _name text; _info jsonb := public.my_login_code_info(); _res jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce((_info ->> 'can_change')::boolean, false) THEN RETURN jsonb_build_object('status', 'off'); END IF;
  _id := public._login_code_person(_mobile);
  IF coalesce(_new, '') !~ '^\d+$' OR NOT (_info -> 'lengths') @> to_jsonb(length(_new)) THEN
    RAISE EXCEPTION 'The new code must be % digits.', (SELECT string_agg(x, ' or ') FROM jsonb_array_elements_text(_info -> 'lengths') x);
  END IF;
  IF _new = right(_mobile, length(_new)) OR _new ~ '^(\d)\1+$' OR position(_new IN '01234567890') > 0 OR position(_new IN '09876543210') > 0 THEN
    RAISE EXCEPTION 'This code is easy to guess. Choose another one.';
  END IF;
  IF _new = _current THEN RAISE EXCEPTION 'The new code is the same as the current one.'; END IF;
  _res := public.login_code_check(_mobile, coalesce(_current, ''), 'profile:' || auth.uid()::text);
  IF _res ->> 'status' <> 'ok' THEN RETURN _res; END IF;
  INSERT INTO public.login_codes(candidate_id, code_hash, code_length, set_by, set_at)
  VALUES (_id, crypt(_new, gen_salt('bf', 8)), length(_new), _id, now())
  ON CONFLICT (candidate_id) DO UPDATE SET code_hash = excluded.code_hash, code_length = excluded.code_length,
    set_by = excluded.set_by, set_at = excluded.set_at;
  SELECT full_name INTO _name FROM public.candidates WHERE id = _id;
  INSERT INTO public.system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, error_message, details, source, user_phone, user_role, ip_address, user_agent)
  VALUES ('Login Codes', 'update', 'login_codes', _id::text, _name, auth.uid(), 'success', '',
    jsonb_build_object('note', 'Changed their own login code'), 'database', '', '', '', '');
  RETURN jsonb_build_object('status', 'ok');
END $$;
REVOKE ALL ON FUNCTION public.my_login_code_info(), public.change_my_login_code(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_login_code_info(), public.change_my_login_code(text, text) TO authenticated;
