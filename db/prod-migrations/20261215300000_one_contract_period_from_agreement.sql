-- One date pair (owner 15-Dec): the client agreement's start/end ARE the contract's start/end.
-- 1) Existing data: each site's current contract takes its latest agreement's dates, a side at a time, only when
--    safe — never drops months that already have attendance/payroll/invoices, never overlaps another contract of
--    the site, never leaves an approved rate revision outside the contract. Skipped sites are listed in
--    _onedate_skipped_20261215 for the team. Backups first.
-- 2) From now on the contract is the one place dates are edited: the site's latest agreement record follows the
--    current contract (trigger), and a new agreement record starts with the contract's dates.
-- 3) Expiry = contract end (agreement only adds "no expiry").
BEGIN;

CREATE TABLE IF NOT EXISTS public._bak_onedate_contracts_20261215 AS SELECT * FROM public.client_contracts WHERE false;
CREATE TABLE IF NOT EXISTS public._bak_onedate_agreements_20261215 AS SELECT * FROM public.client_agreements;
ALTER TABLE public._bak_onedate_contracts_20261215 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public._bak_onedate_agreements_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_onedate_contracts_20261215, public._bak_onedate_agreements_20261215 FROM anon, authenticated;

CREATE TEMP TABLE _od ON COMMIT DROP AS
WITH a AS (
  SELECT DISTINCT ON (unit_id) id agreement_id, unit_id, valid_from, valid_to
  FROM public.client_agreements ORDER BY unit_id, valid_to DESC NULLS LAST, created_at DESC),
c AS (
  SELECT DISTINCT ON (unit_id) id contract_id, unit_id, contract_code, start_date old_start, end_date old_end, status
  FROM public.client_contracts WHERE coalesce(record_type,'client') = 'client'
  ORDER BY unit_id, (status = 'active') DESC, start_date DESC NULLS LAST, created_at DESC)
SELECT a.*, c.contract_id, c.contract_code, c.old_start, c.old_end, c.status
FROM a JOIN c USING (unit_id) WHERE a.valid_from IS NOT NULL OR a.valid_to IS NOT NULL;

CREATE FUNCTION pg_temp._has_data(_u uuid, _from date, _to date) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM (
    SELECT period_start ps, period_end pe FROM public.attendance_sheets WHERE unit_id = _u
    UNION ALL SELECT period_start, period_end FROM public.payroll_runs WHERE unit_id = _u
    UNION ALL SELECT period_start, period_end FROM public.final_invoice_units WHERE unit_id = _u) d
  WHERE d.pe >= _from AND d.ps <= _to) $$;
CREATE FUNCTION pg_temp._overlap(_u uuid, _c uuid, _from date, _to date) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.client_contracts o WHERE o.unit_id = _u AND o.id <> _c
    AND coalesce(o.record_type,'client') = 'client' AND o.status IN ('active','expired','pending')
    AND o.start_date <= _to AND coalesce(o.end_date,'9999-12-31') >= _from) $$;
CREATE FUNCTION pg_temp._rev_outside(_c uuid, _from date, _to date) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.contract_rate_revisions r JOIN public.contract_resources cr ON cr.id = r.resource_id
    WHERE cr.contract_id = _c AND r.status IN ('approved','scheduled') AND (r.effective_from < _from OR r.effective_from > _to)) $$;

CREATE TEMP TABLE _od_plan ON COMMIT DROP AS
SELECT o.*,
  CASE WHEN valid_from IS NULL OR valid_from = old_start THEN 'same'
       WHEN valid_from > coalesce(old_end, '9999-12-31') THEN 'skip: agreement starts after the contract ends'
       WHEN valid_from > old_start AND pg_temp._has_data(unit_id, old_start, valid_from - 1) THEN 'skip: attendance/payroll/invoice before the agreement start'
       WHEN valid_from < old_start AND pg_temp._overlap(unit_id, contract_id, valid_from, old_start - 1) THEN 'skip: earlier contracts cover those months'
       WHEN pg_temp._rev_outside(contract_id, valid_from, coalesce(valid_to, old_end, '9999-12-31')) THEN 'skip: a rate revision starts before it'
       ELSE 'update' END start_decision,
  CASE WHEN valid_to IS NULL OR valid_to = old_end THEN 'same'
       WHEN valid_to < coalesce(valid_from, old_start) THEN 'skip: agreement ends before it starts'
       WHEN valid_to < old_end AND pg_temp._has_data(unit_id, valid_to + 1, old_end) THEN 'skip: site still has attendance/payroll/invoice after the agreement end'
       WHEN valid_to > old_end AND pg_temp._overlap(unit_id, contract_id, old_end + 1, valid_to) THEN 'skip: a later contract covers those months'
       WHEN pg_temp._rev_outside(contract_id, least(coalesce(valid_from, old_start), old_start), valid_to) THEN 'skip: a rate revision starts after it'
       ELSE 'update' END end_decision
FROM _od o;
-- Never produce start after end.
UPDATE _od_plan SET start_decision = 'skip: would start after the contract end', end_decision = CASE WHEN end_decision = 'update' THEN 'skip: would end before the contract start' ELSE end_decision END
WHERE (CASE WHEN start_decision = 'update' THEN valid_from ELSE old_start END)
    > coalesce(CASE WHEN end_decision = 'update' THEN valid_to ELSE old_end END, '9999-12-31');

INSERT INTO public._bak_onedate_contracts_20261215
SELECT c.* FROM public.client_contracts c JOIN _od_plan p ON p.contract_id = c.id
WHERE p.start_decision = 'update' OR p.end_decision = 'update';

UPDATE public.client_contracts c SET
  start_date = CASE WHEN p.start_decision = 'update' THEN p.valid_from ELSE c.start_date END,
  end_date   = CASE WHEN p.end_decision   = 'update' THEN p.valid_to   ELSE c.end_date END
FROM _od_plan p WHERE p.contract_id = c.id AND (p.start_decision = 'update' OR p.end_decision = 'update');

DROP TABLE IF EXISTS public._onedate_skipped_20261215;
CREATE TABLE public._onedate_skipped_20261215 AS
SELECT p.contract_code, u.code unit_code, u.name unit_name, p.old_start contract_start, p.old_end contract_end,
       p.valid_from agreement_start, p.valid_to agreement_end, p.start_decision, p.end_decision
FROM _od_plan p JOIN public.units u ON u.id = p.unit_id
WHERE p.start_decision LIKE 'skip%' OR p.end_decision LIKE 'skip%';
ALTER TABLE public._onedate_skipped_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._onedate_skipped_20261215 FROM anon, authenticated;

-- 2) Going forward: the latest agreement record follows the site's current contract.
CREATE OR REPLACE FUNCTION public.current_contract_of_unit(_unit uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT id FROM public.client_contracts WHERE unit_id = _unit AND coalesce(record_type,'client') = 'client'
  ORDER BY (status = 'active') DESC, start_date DESC NULLS LAST, created_at DESC LIMIT 1 $$;
REVOKE ALL ON FUNCTION public.current_contract_of_unit(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_contract_of_unit(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_agreement_from_contract() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ag uuid;
BEGIN
  IF coalesce(NEW.record_type,'client') <> 'client' OR NEW.unit_id IS NULL THEN RETURN NEW; END IF;
  IF public.current_contract_of_unit(NEW.unit_id) IS DISTINCT FROM NEW.id THEN RETURN NEW; END IF;
  SELECT id INTO ag FROM public.client_agreements WHERE unit_id = NEW.unit_id
  ORDER BY valid_to DESC NULLS LAST, created_at DESC LIMIT 1;
  IF ag IS NULL THEN RETURN NEW; END IF;
  UPDATE public.client_agreements SET
    valid_from = NEW.start_date, valid_from_text = NULL,
    valid_to = NEW.end_date,
    valid_to_text = CASE WHEN coalesce(valid_to_text,'') ~* '(no expiry|indefinite)' AND NEW.end_date IS NULL THEN valid_to_text ELSE NULL END,
    updated_at = now()
  WHERE id = ag AND (valid_from IS DISTINCT FROM NEW.start_date OR valid_to IS DISTINCT FROM NEW.end_date);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_sync_agreement_dates ON public.client_contracts;
CREATE TRIGGER zz_sync_agreement_dates AFTER INSERT OR UPDATE OF start_date, end_date, status ON public.client_contracts
  FOR EACH ROW EXECUTE FUNCTION public.sync_agreement_from_contract();

CREATE OR REPLACE FUNCTION public.agreement_dates_from_contract() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.client_contracts;
BEGIN
  SELECT * INTO c FROM public.client_contracts WHERE id = public.current_contract_of_unit(NEW.unit_id);
  IF c.id IS NOT NULL THEN
    NEW.valid_from := c.start_date; NEW.valid_from_text := NULL;
    NEW.valid_to := c.end_date;
    IF NOT (coalesce(NEW.valid_to_text,'') ~* '(no expiry|indefinite)' AND c.end_date IS NULL) THEN NEW.valid_to_text := NULL; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_agreement_dates_from_contract ON public.client_agreements;
CREATE TRIGGER a0_agreement_dates_from_contract BEFORE INSERT ON public.client_agreements
  FOR EACH ROW EXECUTE FUNCTION public.agreement_dates_from_contract();

-- 3) Expiry = contract end; an agreement only adds "no expiry".
CREATE OR REPLACE FUNCTION public.contract_due_date(_unit uuid, _contract_end date) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.client_agreements a WHERE a.unit_id = _unit AND a.valid_to IS NULL
                           AND coalesce(a.valid_to_text,'') ~* '(no expiry|indefinite)') THEN NULL
              ELSE _contract_end END $$;
CREATE OR REPLACE FUNCTION public.contract_due_dates()
 RETURNS TABLE(unit_id uuid, agreement_start date, due_date date, no_expiry boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT a.unit_id, NULL::date, NULL::date, true
  FROM public.client_agreements a
  WHERE (public.current_user_module_access('contracts','view') OR public.current_user_sales_sees_clients())
    AND a.valid_to IS NULL AND coalesce(a.valid_to_text,'') ~* '(no expiry|indefinite)'
  GROUP BY a.unit_id $$;

COMMIT;
