-- Billing OT and salary OT dated with the rate: old months keep theirs. Everything is rolled back.
BEGIN;
ALTER TABLE final_invoice_units DISABLE TRIGGER USER;
DO $$
DECLARE uid uuid; r contract_resources; o contract_rate_revisions; n contract_rate_revisions; base0 contract_resources; d uuid; msg text;
BEGIN
  SELECT au.id INTO uid FROM auth.users au JOIN candidates x ON au.email='phone-'||x.mobile||'@radiantguard.local' WHERE x.role_key='super_admin' AND x.status='active' LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',uid::text,true), set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
  SELECT x.* INTO r FROM contract_resources x JOIN client_contracts k ON k.id=x.contract_id AND k.status='active' AND k.record_type='client'
    WHERE x.salary_structure->'components'->0 IS NOT NULL AND k.start_date<'2026-12-01' ORDER BY x.id LIMIT 1;
  DELETE FROM contract_rate_revisions WHERE resource_id=r.id;
  DELETE FROM final_invoice_units WHERE unit_id=(SELECT unit_id FROM client_contracts WHERE id=r.contract_id);
  DELETE FROM payroll_runs WHERE unit_id=(SELECT unit_id FROM client_contracts WHERE id=r.contract_id);
  UPDATE contract_resources SET ot_basis='gross', ot_multiplier=2, ot_formula=NULL, ot_hourly_rate=NULL, ot_hourly_esic=NULL, invoice_ed_rate_formula='monthly_billing / billing_days' WHERE id=r.id RETURNING * INTO base0;
  INSERT INTO final_invoice_units(final_invoice_id,unit_id,period_start,period_end) SELECT (SELECT id FROM final_invoices LIMIT 1), k.unit_id, '2026-12-01','2026-12-31' FROM client_contracts k WHERE k.id=r.contract_id;

  -- 1. December is billed: both sides changed "from the next invoice".
  msg := contract_role_change_apply(r.id,'next', jsonb_build_object('ot_basis','hourly','ot_multiplier',1,'ot_formula',null,'ot_hourly_rate',150,'ot_hourly_esic',5,'ot_esi',null,'invoice_ed_rate_formula','',
    'salary_structure', base0.salary_structure || '{"ot":{"basis":"hourly","hourlyRate":80}}'));
  SELECT * INTO o FROM contract_rate_revisions WHERE resource_id=r.id AND status='expired';
  SELECT * INTO n FROM contract_rate_revisions WHERE resource_id=r.id AND status='approved';
  IF o.ot_basis<>'gross' OR o.ot_multiplier<>2 OR o.invoice_ed_rate_formula<>'monthly_billing / billing_days' OR o.salary_structure ? 'ot' THEN RAISE EXCEPTION '1: the old months lost their OT: %', to_jsonb(o)-'components'; END IF;
  IF n.ot_basis<>'hourly' OR n.ot_hourly_rate<>150 OR n.invoice_ed_rate_formula<>'' OR n.salary_structure->'ot'->>'hourlyRate'<>'80' OR n.effective_from<='2026-12-31' THEN RAISE EXCEPTION '2: new rate %', to_jsonb(n)-'components'; END IF;

  -- 2. When the new rate starts the role shows it.
  UPDATE contract_rate_revisions SET effective_from=least(effective_from,current_date), promoted_at=NULL WHERE id=n.id; PERFORM promote_due_contract_rates();
  SELECT * INTO r FROM contract_resources WHERE id=r.id;
  IF r.ot_basis<>'hourly' OR r.invoice_ed_rate_formula IS NOT NULL OR r.salary_structure->'ot'->>'hourlyRate'<>'80' THEN RAISE EXCEPTION '3: role %', to_jsonb(r)-'components'; END IF;

  -- 3. Only the guard's OT edited on the role (any page version) reaches the running rate; the bill stays.
  DELETE FROM final_invoice_units WHERE unit_id=(SELECT unit_id FROM client_contracts WHERE id=r.contract_id);
  UPDATE contract_resources SET salary_structure=jsonb_set(salary_structure,'{ot,hourlyRate}','90') WHERE id=r.id;
  SELECT * INTO n FROM contract_rate_revisions WHERE id=n.id;
  IF n.salary_structure->'ot'->>'hourlyRate'<>'90' OR n.ot_hourly_rate<>150 THEN RAISE EXCEPTION '4: rate %', n.salary_structure->'ot'; END IF;

  -- 4. A revised rate prepared by hand with its own OT: earlier windows that read the role keep the role's.
  DELETE FROM contract_rate_revisions WHERE resource_id=r.id;
  UPDATE contract_resources SET ot_basis='gross', ot_multiplier=1, ot_hourly_rate=NULL, ot_hourly_esic=NULL, salary_structure=salary_structure-'ot' WHERE id=r.id;
  INSERT INTO contract_rate_revisions(contract_id,resource_id,status,gross,components,benefits,deductions,employer_contributions,payroll_day_base_id,billing_day_base_id,shift_hours,ot_basis,ot_hourly_rate,invoice_ed_rate_formula)
    SELECT contract_id,id,'new_rate',gross,components,benefits,deductions,employer_contributions,payroll_day_base_id,billing_day_base_id,shift_hours,'hourly',200,'' FROM contract_resources WHERE id=r.id RETURNING id INTO d;
  PERFORM approve_contract_rate_revision(d, current_date+40, NULL);
  SELECT * INTO o FROM contract_rate_revisions WHERE resource_id=r.id AND status='expired';
  IF o.ot_basis<>'gross' OR o.invoice_ed_rate_formula<>'' THEN RAISE EXCEPTION '5: old window %', to_jsonb(o)-'components'; END IF;
  PERFORM update_scheduled_contract_rate_revision(d, current_date+41, NULL, '{"ot_basis":"hourly","ot_multiplier":1,"ot_formula":null,"ot_hourly_rate":210,"ot_hourly_esic":0,"ot_esi":null}');
  SELECT * INTO n FROM contract_rate_revisions WHERE id=d;
  IF n.ot_hourly_rate<>210 OR n.ot_esi IS NOT NULL OR n.invoice_ed_rate_formula<>'' THEN RAISE EXCEPTION '6: upcoming rate %', to_jsonb(n)-'components'; END IF;
  RAISE NOTICE 'separate-billing-salary-ot: 6/6 passed';
END $$;
ROLLBACK;
