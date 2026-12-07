-- Failed finance refreshes keep the worker's reason (e.g. "Payroll blocked — Head Guard: No saved contract rate…")
-- so the dashboard shows why a site has no totals instead of a generic message. Rows without a reason keep the old text.
CREATE OR REPLACE FUNCTION public.fail_finance_totals(p_rows jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ BEGIN
 UPDATE public.finance_period_totals t SET lease_token=NULL,lease_until=NULL,retry_after=now()+interval '1 hour',
 last_error=coalesce(left(nullif(btrim(p->>'reason'),''),300),'Source read or computation failed; no replacement totals published')
 FROM jsonb_array_elements(p_rows) p WHERE t.unit_id=(p->>'unit_id')::uuid AND t.period_start=(p->>'period_start')::date
 AND t.period_end=(p->>'period_end')::date AND t.lease_token=(p->>'lease_token')::uuid;
END $function$;
