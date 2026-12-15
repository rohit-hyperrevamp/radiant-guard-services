-- Leadership's deal-approval notice opens the full deal overview (Approve / Send back) directly (owner 15-Dec).
CREATE OR REPLACE FUNCTION public.approval_link(_req approval_requests)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE _req.workflow_key
    WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || _req.entity_id
    WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || _req.entity_id || '?approve=1'
    ELSE '/admin/approvals?request=' || _req.id END;
$function$

;
