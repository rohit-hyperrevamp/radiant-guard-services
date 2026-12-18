-- Finance refresh pace (18-Dec): the version-6 recalculation chained a 40-site batch every
-- ~10-20 s (≈7,800 sites an hour) and starved the database for ~30 minutes. One batch a
-- minute at most: a backlog drains steadily and a normal edit still refreshes within a minute.
CREATE OR REPLACE FUNCTION public.dispatch_finance_refresh()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE cfg public.finance_refresh_config; BEGIN
 SELECT * INTO cfg FROM public.finance_refresh_config WHERE id FOR UPDATE;
 IF NOT cfg.enabled OR cfg.last_dispatched_at > now()-interval '60 seconds' THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.finance_period_totals t
 JOIN public.units u ON u.id=t.unit_id LEFT JOIN public.customers c ON c.id=u.customer_id
 WHERE u.status='active' AND (u.customer_id IS NULL OR c.status='active')
 AND (t.calculated_generation IS DISTINCT FROM t.generation OR t.calculation_version<6)
 AND coalesce(t.lease_until,'-infinity')<now() AND coalesce(t.retry_after,'-infinity')<=now()) THEN RETURN; END IF;
 UPDATE public.finance_refresh_config SET last_dispatched_at=now() WHERE id;
 PERFORM net.http_post(url:='https://radiant.hyperrevamp.com/api/public/hooks/finance-refresh',
 headers:=jsonb_build_object('Content-Type','application/json','x-finance-key',cfg.hook_key),body:='{}'::jsonb,timeout_milliseconds:=120000);
END $function$;

-- A finished batch asks for the next one but no longer clears the timer, so it waits out the minute.
CREATE OR REPLACE FUNCTION public.continue_finance_refresh()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ BEGIN
 PERFORM public.dispatch_finance_refresh();
END $function$;

-- The safety job checks every minute (a cheap EXISTS when nothing waits), so a backlog keeps draining.
SELECT cron.alter_job(jobid, schedule := '* * * * *') FROM cron.job WHERE jobname = 'finance-summary-recovery';
