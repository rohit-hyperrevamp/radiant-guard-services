-- Finance totals: this pay month first, and no missed turns (owner 25-Dec).
-- 1. Order: periods ending in the current month, then periods already started (newest first), future ones last.
--    It was newest end date first, so January and February were worked out before December.
-- 2. The gap was 60 s and the cron runs every 60 s, so every other turn was skipped. 50 s = one turn a minute.
-- 3. finance_refresh_config.workers = batches of 40 sent per turn (1 normally; raise for a big recalculation,
--    then put it back). Batches never take the same row (SKIP LOCKED). Never chain turns back to back.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.finance_refresh_config ADD COLUMN IF NOT EXISTS workers integer NOT NULL DEFAULT 1 CHECK (workers BETWEEN 1 AND 8);

CREATE OR REPLACE FUNCTION public.claim_finance_totals(p_limit integer DEFAULT 60)
 RETURNS SETOF finance_period_totals
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN RETURN QUERY
 WITH picked AS (SELECT t.unit_id,t.period_start,t.period_end FROM public.finance_period_totals t
 JOIN public.units u ON u.id=t.unit_id LEFT JOIN public.customers c ON c.id=u.customer_id
 WHERE u.status='active' AND (u.customer_id IS NULL OR c.status='active')
 AND (t.calculated_generation IS DISTINCT FROM t.generation OR t.calculation_version<7)
 AND coalesce(t.lease_until,'-infinity')<now() AND coalesce(t.retry_after,'-infinity')<=now()
 ORDER BY (date_trunc('month',t.period_end::timestamp)=date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata')) DESC,
   (t.period_start>(now() AT TIME ZONE 'Asia/Kolkata')::date), t.period_end DESC
 LIMIT least(greatest(p_limit,1),100) FOR UPDATE OF t SKIP LOCKED)
 UPDATE public.finance_period_totals t SET lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes'
 FROM picked p WHERE (t.unit_id,t.period_start,t.period_end)=(p.unit_id,p.period_start,p.period_end) RETURNING t.*;
END $function$;

CREATE OR REPLACE FUNCTION public.dispatch_finance_refresh()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE cfg public.finance_refresh_config; BEGIN
 SELECT * INTO cfg FROM public.finance_refresh_config WHERE id;
 IF NOT FOUND OR NOT cfg.enabled OR cfg.last_dispatched_at > now()-interval '50 seconds' THEN RETURN; END IF;
 SELECT * INTO cfg FROM public.finance_refresh_config WHERE id FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT cfg.enabled OR cfg.last_dispatched_at > now()-interval '50 seconds' THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.finance_period_totals t
 JOIN public.units u ON u.id=t.unit_id LEFT JOIN public.customers c ON c.id=u.customer_id
 WHERE u.status='active' AND (u.customer_id IS NULL OR c.status='active')
 AND (t.calculated_generation IS DISTINCT FROM t.generation OR t.calculation_version<7)
 AND coalesce(t.lease_until,'-infinity')<now() AND coalesce(t.retry_after,'-infinity')<=now()) THEN RETURN; END IF;
 UPDATE public.finance_refresh_config SET last_dispatched_at=now() WHERE id;
 FOR i IN 1..cfg.workers LOOP
 PERFORM net.http_post(url:='https://radiant.hyperrevamp.com/api/public/hooks/finance-refresh',
 headers:=jsonb_build_object('Content-Type','application/json','x-finance-key',cfg.hook_key),body:='{}'::jsonb,timeout_milliseconds:=120000);
 END LOOP;
END $function$;
