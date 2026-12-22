-- Reopen / save "timed out" (owner 22-Dec, CLI4213): dispatch_finance_refresh() runs at the end of
-- every finance-dirtying write (attendance sheets, payroll runs, entries, contracts …) and took the
-- single finance_refresh_config row FOR UPDATE, keeping it locked until the caller's transaction
-- ended. Every save in the app queued on that row behind any long write (payroll posting, imports,
-- rules re-run) and hit the 8 s lock/statement limit. Now: a cheap unlocked check first, then
-- SKIP LOCKED — if another transaction is dispatching, this one simply returns (the cron
-- finance-summary-recovery dispatches every minute, so nothing is missed). Pacing (one batch a
-- minute, 18-Dec) is unchanged.
CREATE OR REPLACE FUNCTION public.dispatch_finance_refresh()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE cfg public.finance_refresh_config; BEGIN
 SELECT * INTO cfg FROM public.finance_refresh_config WHERE id;
 IF NOT FOUND OR NOT cfg.enabled OR cfg.last_dispatched_at > now()-interval '60 seconds' THEN RETURN; END IF;
 SELECT * INTO cfg FROM public.finance_refresh_config WHERE id FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT cfg.enabled OR cfg.last_dispatched_at > now()-interval '60 seconds' THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.finance_period_totals t
 JOIN public.units u ON u.id=t.unit_id LEFT JOIN public.customers c ON c.id=u.customer_id
 WHERE u.status='active' AND (u.customer_id IS NULL OR c.status='active')
 AND (t.calculated_generation IS DISTINCT FROM t.generation OR t.calculation_version<7)
 AND coalesce(t.lease_until,'-infinity')<now() AND coalesce(t.retry_after,'-infinity')<=now()) THEN RETURN; END IF;
 UPDATE public.finance_refresh_config SET last_dispatched_at=now() WHERE id;
 PERFORM net.http_post(url:='https://radiant.hyperrevamp.com/api/public/hooks/finance-refresh',
 headers:=jsonb_build_object('Content-Type','application/json','x-finance-key',cfg.hook_key),body:='{}'::jsonb,timeout_milliseconds:=120000);
END $function$;
