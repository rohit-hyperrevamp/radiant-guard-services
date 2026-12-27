-- HR was given "Edit" on Employees but not "Approve joiners"; the only save rules on candidates were for
-- approvers, so their edits were refused. People whom Access Control lets edit employees may now save
-- approved / active / inactive people they can already see. Unchanged and still enforced by triggers:
-- admin/leadership roles, own role, bank/identity approval, joiner steps, blacklist. Joiners (draft/pending)
-- stay with the submitter and the approvers.
DROP POLICY IF EXISTS "Employee editors update employees" ON public.candidates;
CREATE POLICY "Employee editors update employees" ON public.candidates FOR UPDATE TO authenticated
USING (status = ANY (ARRAY['approved','active','inactive'])
  AND (SELECT public.is_current_employee_active())
  AND (SELECT COALESCE(public.current_user_action_allowed('employees','edit','edit'), false)))
WITH CHECK (status = ANY (ARRAY['approved','active','inactive'])
  AND (SELECT public.is_current_employee_active())
  AND (SELECT COALESCE(public.current_user_action_allowed('employees','edit','edit'), false)));
