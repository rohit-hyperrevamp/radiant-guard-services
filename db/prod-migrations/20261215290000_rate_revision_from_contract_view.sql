-- Rate revision is started from the contract view (owner 15-Dec): any Contracts viewer may ASK leadership to start one
-- (workflow contract_rate_revision_access unchanged) and read the revision journey. Approving rates stays with leadership.
BEGIN;
CREATE OR REPLACE FUNCTION public.crm_rate_revision_ask(_contract uuid, _reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.client_contracts; un public.units; rr public.crm_rate_revisions; rid uuid;
BEGIN
  IF NOT (public.current_user_sales_sees_clients() OR public.current_user_module_access('contracts','view')) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 5 THEN RAISE EXCEPTION 'Write why the rates need revising'; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = _contract;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Contract not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_rate_revisions WHERE contract_id = _contract
             AND status IN ('asked','drafting','sent','changes','accepted','submitted')) THEN
    RAISE EXCEPTION 'A rate revision for this contract is already open';
  END IF;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  INSERT INTO public.crm_rate_revisions(contract_id, reason) VALUES (_contract, trim(_reason)) RETURNING * INTO rr;
  rid := public.approval_create('contract_rate_revision_access', 'crm_rate_revision', rr.id,
    'Start rate revision · ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, ''),
    jsonb_build_object('contract_code', c.contract_code, 'unit_code', un.code, 'unit_name', un.name,
                       'start_date', c.start_date, 'end_date', c.end_date),
    trim(_reason));
  UPDATE public.crm_rate_revisions SET access_request_id = rid WHERE id = rr.id;
  PERFORM public._crm_rr_log(rr.id, 'Asked leadership to start a rate revision', _reason);
  RETURN rr.id;
END $function$

;
ALTER POLICY "crm rate revisions read" ON public.crm_rate_revisions USING (
  (SELECT public.current_user_sales_sees_clients()) OR (SELECT public.current_user_can_edit_contract_rates())
  OR (SELECT public.current_user_module_access('contracts','view')));
COMMIT;
