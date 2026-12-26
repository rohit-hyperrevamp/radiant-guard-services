-- Speed (26-Dec): registers and the morning brief read a month in pages of 1,000 rows (about 100 requests for four months).
-- These return the same rows in one answer. SECURITY INVOKER: every table's own access rules still decide what is returned.
CREATE OR REPLACE FUNCTION public.register_sheet_periods(_from date, _to date)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', s.unit_id, 'period_start', s.period_start, 'period_end', s.period_end) ORDER BY s.id), '[]'::jsonb)
    FROM public.attendance_sheets s WHERE s.period_end BETWEEN _from AND _to;
$function$;

-- Every span of the sites that have a client contract starting after _after.
CREATE OR REPLACE FUNCTION public.register_contract_spans(_after date)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH c AS MATERIALIZED (
    SELECT id, unit_id, start_date, end_date FROM public.client_contracts
     WHERE record_type = 'client' AND status IN ('active','expired') AND unit_id IS NOT NULL)
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', c.unit_id, 'start_date', c.start_date, 'end_date', c.end_date) ORDER BY c.id), '[]'::jsonb)
    FROM c WHERE c.unit_id IN (SELECT l.unit_id FROM c l WHERE l.start_date > _after);
$function$;

CREATE OR REPLACE FUNCTION public.register_finance_totals(_start date, _end date)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(t) - 'lease_token' - 'lease_until' ORDER BY t.unit_id), '[]'::jsonb)
    FROM public.finance_period_totals t WHERE t.period_start = _start AND t.period_end = _end;
$function$;

REVOKE ALL ON FUNCTION public.register_sheet_periods(date, date), public.register_contract_spans(date), public.register_finance_totals(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_sheet_periods(date, date), public.register_contract_spans(date), public.register_finance_totals(date, date) TO authenticated, service_role;
