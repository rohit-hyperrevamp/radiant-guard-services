-- Finance dirty marking: contract_rate_revisions now marks only its contract's site (like contract_resources), not every site-month.
CREATE OR REPLACE FUNCTION public.dirty_finance_totals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE affected jsonb; BEGIN
 IF TG_OP='INSERT' THEN SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO affected FROM new_rows r;
 ELSIF TG_OP='DELETE' THEN SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO affected FROM old_rows r;
 ELSE SELECT coalesce(jsonb_agg(j),'[]') INTO affected FROM (SELECT to_jsonb(r) j FROM new_rows r UNION SELECT to_jsonb(r) FROM old_rows r) x; END IF;
 IF affected='[]'::jsonb THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='candidates' THEN
 IF NOT EXISTS(SELECT 1 FROM new_rows n JOIN old_rows o ON n.id=o.id WHERE
 (to_jsonb(n)-ARRAY['updated_at','last_seen_at','last_location_at','latitude','longitude','photo_url','photo_thumb_url']) IS DISTINCT FROM
 (to_jsonb(o)-ARRAY['updated_at','last_seen_at','last_location_at','latitude','longitude','photo_url','photo_thumb_url'])) THEN RETURN NULL; END IF;
 END IF;
 IF TG_TABLE_NAME='attendance_entries' THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(affected) r WHERE (r->>'unit_id')::uuid=t.unit_id
 AND (r->>'entry_date')::date BETWEEN t.period_start AND t.period_end);
 ELSIF TG_TABLE_NAME IN ('attendance_sheets','payroll_runs','final_invoice_units','invoice_extra_charges') THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(affected) r WHERE (r->>'unit_id')::uuid=t.unit_id
 AND ((r->>'period_end') IS NULL OR (r->>'period_end')::date=t.period_end));
 ELSIF TG_TABLE_NAME='payroll_run_snapshots' THEN
 -- The run's own site plus every site where the same people worked inside the run's window
 -- (shared PT / employer cost). Testing every site's overlapping period timed out amendment posting.
 WITH r AS (
   SELECT DISTINCT (x->>'unit_id')::uuid AS unit_id, (x->>'candidate_id')::uuid AS candidate_id,
          pr.period_start AS ps, pr.period_end AS pe
     FROM jsonb_array_elements(affected) x
     LEFT JOIN public.payroll_runs pr ON pr.id=(x->>'payroll_run_id')::uuid
 ), hit AS (
   SELECT t.unit_id,t.period_start,t.period_end FROM public.finance_period_totals t
     JOIN (SELECT DISTINCT unit_id, ps, pe FROM r) u ON u.unit_id=t.unit_id
      AND (u.ps IS NULL OR (t.period_start<=u.pe AND t.period_end>=u.ps))
   UNION
   SELECT t.unit_id,t.period_start,t.period_end
     FROM (SELECT DISTINCT candidate_id, ps, pe FROM r WHERE candidate_id IS NOT NULL AND ps IS NOT NULL) c
     JOIN public.attendance_entries a ON a.candidate_id=c.candidate_id AND a.entry_date BETWEEN c.ps AND c.pe
     JOIN public.finance_period_totals t ON t.unit_id=a.unit_id AND a.entry_date BETWEEN t.period_start AND t.period_end
 )
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
   FROM hit WHERE hit.unit_id=t.unit_id AND hit.period_start=t.period_start AND hit.period_end=t.period_end;
 ELSIF TG_TABLE_NAME='pt_site_allocations' THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(affected) r
 WHERE (r->>'period_year') IS NOT NULL AND (r->>'period_month') IS NOT NULL
 AND date_trunc('month',t.period_end)::date=make_date((r->>'period_year')::int,(r->>'period_month')::int,1));
 ELSIF TG_TABLE_NAME IN ('candidates','candidate_units','employee_wages','employee_scope_assignments','additions','deductions') THEN
 -- Same periods as before (the row's site, plus every period where the person has attendance),
 -- but found from the affected people's own attendance (index on candidate_id, entry_date)
 -- instead of testing every finance period against every row: payroll posting timed out.
 WITH r AS (
   SELECT DISTINCT (x->>'unit_id')::uuid AS unit_id,
     coalesce((x->>'candidate_id')::uuid,CASE WHEN TG_TABLE_NAME='candidates' THEN (x->>'id')::uuid END) AS candidate_id
   FROM jsonb_array_elements(affected) x
 ), hit AS (
   SELECT t.unit_id,t.period_start,t.period_end FROM public.finance_period_totals t JOIN (SELECT DISTINCT unit_id FROM r WHERE unit_id IS NOT NULL) u ON u.unit_id=t.unit_id
   UNION
   SELECT t.unit_id,t.period_start,t.period_end
   FROM (SELECT DISTINCT candidate_id FROM r WHERE candidate_id IS NOT NULL) c
   JOIN public.attendance_entries a ON a.candidate_id=c.candidate_id
   JOIN public.finance_period_totals t ON t.unit_id=a.unit_id AND a.entry_date BETWEEN t.period_start AND t.period_end
 )
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 FROM hit WHERE hit.unit_id=t.unit_id AND hit.period_start=t.period_start AND hit.period_end=t.period_end;
 -- A rate revision belongs to one contract: only its site's months need recalculating (18-Dec: bumping every site per revision made bulk rate updates take minutes each).
 ELSIF TG_TABLE_NAME IN ('contract_resources','contract_rate_revisions') THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE t.unit_id IN (SELECT c.unit_id FROM public.client_contracts c JOIN jsonb_array_elements(affected) r ON c.id=(r->>'contract_id')::uuid);
 ELSIF TG_TABLE_NAME IN ('units','client_contracts') THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(affected) r WHERE t.unit_id=CASE WHEN TG_TABLE_NAME='units' THEN (r->>'id')::uuid ELSE (r->>'unit_id')::uuid END);
 ELSIF TG_TABLE_NAME='customers' THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE t.unit_id IN (SELECT u.id FROM public.units u JOIN jsonb_array_elements(affected) r ON u.customer_id=(r->>'id')::uuid);
 ELSIF TG_TABLE_NAME='client_holidays' THEN
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(affected) r, jsonb_array_elements_text(coalesce(r->'unit_ids','[]'::jsonb)) uid
   WHERE uid::uuid=t.unit_id AND (r->>'holiday_date')::date BETWEEN t.period_start AND t.period_end);
 ELSIF TG_TABLE_NAME='final_invoices' THEN
 -- Only the sites this invoice covers (links are kept in final_invoice_units, which has its own scoped trigger).
 UPDATE public.finance_period_totals t SET generation=generation+1,retry_after=NULL
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(affected) r JOIN public.final_invoice_units fu ON fu.final_invoice_id=(r->>'id')::uuid
 WHERE fu.unit_id=t.unit_id AND fu.period_end=t.period_end);
 ELSIF TG_TABLE_NAME IN ('allowance_types','cost_components','payroll_day_bases','billing_day_bases','attendance_codes','professional_tax_slabs','pincode_ranges','labour_welfare_funds','public_holidays','addition_types') THEN
 UPDATE public.finance_period_totals SET generation=generation+1,retry_after=NULL WHERE true;
 ELSE
 RETURN NULL;
 END IF;
 PERFORM public.dispatch_finance_refresh(); RETURN NULL;
END $function$;
