-- Management fee is margin, never a salary cost (owner 15-Dec): the default salary copy of billing leaves out
-- management-fee ADD-ON lines (name like management fee / service charge, not placed as an ordinary line).
-- Reliever charges are still copied (they are a real cost — paid to relievers). Existing structures unchanged.
CREATE OR REPLACE FUNCTION public._salary_copy_without_fee(_lines jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY o), '[]'::jsonb)
  FROM jsonb_array_elements(coalesce(_lines, '[]'::jsonb)) WITH ORDINALITY AS t(x, o)
  WHERE NOT (coalesce(x->>'name', '') ~* '(management|mgmt)\s*fee|service\s*(fee|charge)'
             AND coalesce(x->>'billingAddOn', 'true') <> 'false')
$$;
REVOKE ALL ON FUNCTION public._salary_copy_without_fee(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._salary_copy_without_fee(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.salary_structure_default_copy()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.salary_structure is null or new.salary_structure = '{}'::jsonb then
    if coalesce(jsonb_array_length(coalesce(new.components,'[]'::jsonb)),0) > 0 then
      new.salary_structure := jsonb_build_object(
        'components', coalesce(new.components,'[]'::jsonb),
        'benefits', public._salary_copy_without_fee(new.benefits),
        'deductions', coalesce(new.deductions,'[]'::jsonb),
        'employer_contributions', public._salary_copy_without_fee(new.employer_contributions));
    end if;
  end if;
  return new;
end $function$;
