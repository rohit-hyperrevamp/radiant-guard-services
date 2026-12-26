-- Speed (26-Dec): the document count was worked out in full every 5 minutes (about 3 s each) although nothing had changed.
-- Same data (same generation) and same India day: keep the saved counts fresh instead; still a full count at least hourly.
CREATE OR REPLACE FUNCTION public.document_followup_summary_refresh()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_gen bigint;
  v_today text := (now() AT TIME ZONE 'Asia/Kolkata')::date::text;
  v_base text;
  n integer;
BEGIN
  -- Read the generation BEFORE computing: a write during the computation bumps
  -- it, so these rows are simply never read and the next call recomputes.
  SELECT last_value INTO v_gen FROM public.rpc_cache_gen_document_followup;
  v_base := 'document_followup_full|' || v_today || '|g' || v_gen::text;
  IF EXISTS (SELECT 1 FROM public.rpc_cache WHERE key = v_base AND computed_at > now() - interval '55 minutes') THEN
    UPDATE public.rpc_cache SET computed_at = now()
     WHERE key = ANY (ARRAY(SELECT 'document_followup_summary|' || s || '|||g' || v_gen::text FROM unnest(ARRAY['active', 'all', 'inactive']) s));
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 3 THEN RETURN n; END IF;
  END IF;
  WITH dated AS MATERIALIZED (SELECT * FROM public._document_followup_pending_all()),
  st(s) AS (VALUES ('active'::text), ('all'), ('inactive')),
  p AS MATERIALIZED (
    SELECT st.s, x.* FROM st JOIN dated x
      ON (st.s = 'all' OR (st.s = 'exits' AND x.purpose = 'offboarding') OR (st.s IN ('active', 'inactive') AND (st.s = 'active') = x.active))
  ),
  payloads AS (
    SELECT 'document_followup_summary|' || st.s || '|||g' || v_gen::text AS k,
      jsonb_build_object(
        'exits', (SELECT count(DISTINCT id) FROM dated WHERE purpose = 'offboarding'),
        'exit_overdue', (SELECT count(*) FROM dated WHERE purpose = 'offboarding' AND overdue),
        'people', (SELECT count(DISTINCT coalesce(p.rec_id, p.id)) FROM p WHERE p.s = st.s),
        'overdue', (SELECT count(*) FROM p WHERE p.s = st.s AND p.overdue),
        'types', coalesce((SELECT jsonb_object_agg(t.k, t.n) FROM (SELECT k, count(*) n FROM p, unnest(p.missing) k WHERE p.s = st.s GROUP BY k) t), '{}'::jsonb),
        'details', coalesce((SELECT jsonb_object_agg(t.k, t.n) FROM (SELECT k, count(*) n FROM p, unnest(p.missing_details) k WHERE p.s = st.s GROUP BY k) t), '{}'::jsonb)
      ) AS payload
    FROM st
  )
  INSERT INTO public.rpc_cache(key, payload, computed_at)
  SELECT k, payload, now() FROM payloads
  ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.rpc_cache(key, payload, computed_at) VALUES (v_base, '{}'::jsonb, now())
  ON CONFLICT (key) DO UPDATE SET computed_at = EXCLUDED.computed_at;
  -- Drop stale generations, old date ranges and pre-generation keys.
  DELETE FROM public.rpc_cache
   WHERE (key LIKE 'document_followup_summary|%' OR (key LIKE 'document_followup_full|%' AND key <> v_base)) AND computed_at < now() - interval '1 hour';
  RETURN n;
END $function$;
