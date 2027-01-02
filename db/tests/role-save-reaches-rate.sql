-- A role saved by ANY page version reaches the rate that bills now (28-Dec). Private test copy only; run in a transaction that is rolled back.
create or replace function pg_temp.act(_code text) returns void language plpgsql security definer as $$
declare u uuid; begin
  select x.id into u from auth.users x join candidates c on x.email = 'phone-'||c.mobile||'@radiantguard.local' where c.employee_code = _code;
  perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated')::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
end $$;
create or replace function pg_temp.fails(_sql text) returns text language plpgsql as $$ begin execute _sql; return 'NO ERROR'; exception when others then return left(sqlerrm, 400); end $$;
create or replace function pg_temp.ok(_what text, _good boolean, _saw text default '') returns text language sql as
$$ select case when _good then 'PASS ' else 'FAIL ' end || _what || case when _good then '' else ' -> ' || coalesce(_saw,'null') end $$;
create or replace function pg_temp.tick(_l jsonb, _on boolean) returns jsonb language sql as $$ select jsonb_set(_l, '{0,includeInOt}', to_jsonb(_on)) $$;
select pg_temp.act('');
create temp table r as select r.id, r.contract_id, k.unit_id, r.components, r.gross from contract_resources r join client_contracts k on k.id=r.contract_id join units u on u.id=k.unit_id where u.code='CLI9006' and k.status='active' limit 1;
grant all on r to public;
delete from final_invoice_units where unit_id in (select unit_id from r); delete from payroll_runs where unit_id in (select unit_id from r);
delete from contract_rate_revisions where resource_id in (select id from r);
update contract_resources set salary_structure = jsonb_build_object('components', components, 'benefits', '[]'::jsonb, 'deductions', '[]'::jsonb, 'employer_contributions', '[]'::jsonb) where id=(select id from r);
insert into contract_rate_revisions(contract_id,resource_id,status,effective_from,gross,components,benefits,deductions,employer_contributions,salary_structure,payroll_day_base_id,billing_day_base_id,shift_hours)
 select contract_id,id,'approved',current_date-20,gross,components,benefits,deductions,employer_contributions,salary_structure,payroll_day_base_id,billing_day_base_id,shift_hours from contract_resources where id=(select id from r);
create or replace function pg_temp.rate() returns contract_rate_revisions language sql as $$ select v from contract_rate_revisions v where resource_id=(select id from r) and status='approved' $$;
select pg_temp.act('90010');
update contract_resources set components=pg_temp.tick(components,false), salary_structure=jsonb_set(salary_structure,'{components}',pg_temp.tick(salary_structure->'components',false)) where id=(select id from r);
select pg_temp.ok('OT tick reaches billing and salary of the rate', (select (pg_temp.rate()).components->0->>'includeInOt'='false' and (pg_temp.rate()).salary_structure->'components'->0->>'includeInOt'='false'));
update contract_resources set components=jsonb_set(components,'{0,amount}','12345'), gross=gross+1 where id=(select id from r);
select pg_temp.ok('an amount reaches the rate', (select (pg_temp.rate()).components->0->>'amount'='12345'));
update contract_resources set quantity=quantity+1 where id=(select id from r);
-- A bill made earlier (today's rule asks for approved attendance first; that is not what is tested here).
select pg_temp.act('');
alter table final_invoice_units disable trigger user;
insert into final_invoice_units(final_invoice_id,unit_id,period_start,period_end) select (select id from final_invoices limit 1), unit_id, current_date-20, current_date-1 from r;
alter table final_invoice_units enable trigger user;
select pg_temp.act('90010');
select pg_temp.ok('bills made: an older page is refused with what to do', x like 'Not saved: this role is billed by its rate from%', x) from pg_temp.fails(format('update contract_resources set components=pg_temp.tick(components,true) where id=%L',(select id from r))) x;
select pg_temp.ok('bills made: people count still saves', x='NO ERROR', x) from pg_temp.fails(format('update contract_resources set quantity=quantity+1, components=components where id=%L',(select id from r))) x;
select contract_role_change_apply((select id from r),'current',jsonb_build_object('components',pg_temp.tick((select components from contract_resources where id=(select id from r)),true))) is not null;
select pg_temp.ok('bills made: rate first, then the role, saves', x='NO ERROR', x) from pg_temp.fails(format('update contract_resources set components=pg_temp.tick(components,true) where id=%L',(select id from r))) x;
select pg_temp.act('');
update contract_resources set components=pg_temp.tick(components,false) where id=(select id from r);
select pg_temp.ok('SQL without a person leaves the rate alone', (select (pg_temp.rate()).components->0->>'includeInOt'='true'));
