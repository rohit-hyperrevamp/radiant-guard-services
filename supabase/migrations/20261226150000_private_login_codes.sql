-- Private login codes (owner plan 26-Dec, step 1): chosen roles must pick their own code before they can work, and a
-- log in from a new phone or computer tells the person. Off for every role until switched on in Control Center → Login Codes.
ALTER TABLE public.login_code_settings ADD COLUMN IF NOT EXISTS private_roles text[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS public.login_devices (
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  device_hash text NOT NULL,
  label text NOT NULL DEFAULT '',
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, device_hash)
);
ALTER TABLE public.login_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.login_devices FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_login_code_info()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN s.method = 'code' AND p.id IS NOT NULL
              THEN jsonb_build_object('can_change', true, 'length', coalesce(l.code_length, s.code_length),
                     'lengths', to_jsonb(ARRAY(SELECT n FROM unnest(ARRAY[4, 6, 8]) n
                        WHERE n >= CASE WHEN r.private THEN greatest(s.code_length, 6) ELSE s.code_length END
                          AND (n <= 6 OR s.code_length = 8))),
                     'own', l.candidate_id IS NOT NULL, 'set_at', l.set_at,
                     'must_change', r.private AND l.set_by IS DISTINCT FROM p.id)
              ELSE jsonb_build_object('can_change', false, 'must_change', false) END
    FROM public.login_code_settings s
    LEFT JOIN LATERAL (SELECT public._login_code_person(public.current_user_mobile()) AS id) p ON true
    LEFT JOIN LATERAL (SELECT coalesce((SELECT coalesce(c.role_key, '') = ANY (s.private_roles) FROM public.candidates c WHERE c.id = p.id), false) AS private) r ON true
    LEFT JOIN public.login_codes l ON l.candidate_id = p.id;
$function$;

-- First private code: the person has just logged in with the default code (or one somebody else set for them), so it is
-- not asked again. A code set by another person is not private, so they still choose their own.
CREATE OR REPLACE FUNCTION public.set_my_first_login_code(_new text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE _mobile text := public.current_user_mobile(); _id uuid; _name text; _info jsonb := public.my_login_code_info();
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce((_info ->> 'must_change')::boolean, false) THEN RETURN jsonb_build_object('status', 'off'); END IF;
  _id := public._login_code_person(_mobile);
  IF coalesce(_new, '') !~ '^\d+$' OR NOT (_info -> 'lengths') @> to_jsonb(length(_new)) THEN
    RAISE EXCEPTION 'The code must be % digits.', (SELECT string_agg(x, ' or ') FROM jsonb_array_elements_text(_info -> 'lengths') x);
  END IF;
  IF _new = right(_mobile, length(_new)) OR _new ~ '^(\d)\1+$' OR position(_new IN '01234567890') > 0 OR position(_new IN '09876543210') > 0 THEN
    RAISE EXCEPTION 'This code is easy to guess. Choose another one.';
  END IF;
  INSERT INTO public.login_codes(candidate_id, code_hash, code_length, set_by, set_at)
  VALUES (_id, crypt(_new, gen_salt('bf', 8)), length(_new), _id, now()) 
  ON CONFLICT (candidate_id) DO UPDATE SET code_hash = excluded.code_hash, code_length = excluded.code_length, set_by = excluded.set_by, set_at = excluded.set_at
    WHERE login_codes.set_by IS DISTINCT FROM excluded.candidate_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'off'); END IF;
  SELECT full_name INTO _name FROM public.candidates WHERE id = _id;
  INSERT INTO public.system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, error_message, details, source, user_phone, user_role, ip_address, user_agent)
  VALUES ('Login Codes', 'update', 'login_codes', _id::text, _name, auth.uid(), 'success', '',
    jsonb_build_object('note', 'Chose their private login code'), 'database', '', '', '', '');
  RETURN jsonb_build_object('status', 'ok');
END $function$;

CREATE OR REPLACE FUNCTION public.login_code_settings_get()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if not public.current_user_can_manage_login_codes() then raise exception 'You do not have access to login codes.'; end if;
  return (select jsonb_build_object('method', s.method, 'code_length', s.code_length, 'updated_at', s.updated_at,
            'updated_by', (select c.full_name from public.candidates c where c.id = s.updated_by),
            'can_switch', public.current_user_is_super_admin() or public.current_user_role_key() = 'leadership',
            'private_roles', to_jsonb(s.private_roles),
            'roles', (select coalesce(jsonb_agg(jsonb_build_object('key', x.k, 'name', (select r.name from public.roles r where r.key = x.k limit 1), 'people', x.n, 'own', x.o) order by x.n), '[]'::jsonb)
                        from (select coalesce(c.role_key, '') k, count(*) n, count(l.candidate_id) o
                                from public.candidates c left join public.login_codes l on l.candidate_id = c.id
                               where c.status = 'active' and coalesce(c.is_enabled, true) and coalesce(c.role_key, '') <> 'super_admin'
                               group by 1) x))
          from public.login_code_settings s);
end $function$;

CREATE OR REPLACE FUNCTION public.login_code_private_roles_save(_roles text[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _old text[]; _clean text[] := ARRAY(SELECT DISTINCT r FROM unnest(coalesce(_roles, '{}')) r WHERE r IS NOT NULL AND r <> 'super_admin' ORDER BY r);
BEGIN
  IF NOT (public.current_user_is_super_admin() OR coalesce(public.current_user_role_key(), '') = 'leadership') THEN
    RAISE EXCEPTION 'Only the Super Admin or Leadership can change how people log in.';
  END IF;
  SELECT private_roles INTO _old FROM public.login_code_settings FOR UPDATE;
  UPDATE public.login_code_settings SET private_roles = _clean, updated_at = now(), updated_by = public.current_user_candidate_id();
  INSERT INTO public.system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, error_message, details, source, user_phone, user_role, ip_address, user_agent)
  VALUES ('Login Codes', 'update', 'login_code_settings', '', 'Who needs a private code', auth.uid(), 'success', '',
    jsonb_build_object('from', to_jsonb(_old), 'to', to_jsonb(_clean)), 'database', '', '', '', '');
  RETURN public.login_code_settings_get();
END $function$;

-- Called by the server after a right code. The first device is only remembered; a later new one sends a notice.
CREATE OR REPLACE FUNCTION public.login_device_seen(_mobile text, _device text, _label text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE _id uuid := public._login_code_person(_mobile); _hash text; _known boolean; _user uuid; _what text := left(coalesce(nullif(trim(_label), ''), 'a new device'), 60);
BEGIN
  IF _id IS NULL OR coalesce(length(_device), 0) < 16 THEN RETURN false; END IF;
  _hash := encode(digest(_device, 'sha256'), 'hex');
  UPDATE public.login_devices SET last_seen = now(), label = _what WHERE candidate_id = _id AND device_hash = _hash;
  IF FOUND THEN RETURN false; END IF;
  _known := EXISTS (SELECT 1 FROM public.login_devices WHERE candidate_id = _id);
  INSERT INTO public.login_devices(candidate_id, device_hash, label) VALUES (_id, _hash, _what) ON CONFLICT DO NOTHING;
  IF NOT _known THEN RETURN false; END IF;
  _user := public.get_user_id_by_candidate_id(_id);
  IF _user IS NOT NULL THEN
    PERFORM public.transport_notify(_user, 'login_new_device', 'New log in to your account',
      'Your account was opened on ' || _what || ' at ' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM') || '. Not you? Change your login code in Profile.',
      '/admin/profile', 'login_devices', _id::text);
  END IF;
  RETURN true;
END $function$;

REVOKE ALL ON FUNCTION public.set_my_first_login_code(text), public.login_code_private_roles_save(text[]), public.login_device_seen(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_first_login_code(text), public.login_code_private_roles_save(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.login_device_seen(text, text, text) TO service_role;
