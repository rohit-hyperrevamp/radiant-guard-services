-- Owner answers 11, 12 and 14 of 28-Dec on made-up people (private test copy only; run in a transaction that is rolled back).
create or replace function pg_temp.act(_code text) returns void language plpgsql security definer as $$
declare u uuid; begin
  select x.id into u from auth.users x join candidates c on x.email = 'phone-'||c.mobile||'@radiantguard.local' where c.employee_code = _code;
  if u is null and _code <> '' then raise exception 'no login for %', _code; end if;
  perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated')::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
end $$;
create or replace function pg_temp.fails(_sql text) returns text language plpgsql as $$
begin execute _sql; return 'NO ERROR'; exception when others then return left(sqlerrm, 400); end $$;
create or replace function pg_temp.ok(_what text, _good boolean, _saw text default '') returns text language sql as
$$ select case when _good then 'PASS ' else 'FAIL ' end || _what || case when _good then '' else ' -> ' || coalesce(_saw,'null') end $$;
create or replace function pg_temp.err(_what text, _sql text, _like text) returns text language plpgsql as $$
declare x text := pg_temp.fails(_sql); begin return pg_temp.ok(_what, x like _like, x); end $$;
select pg_temp.act('');
select pg_temp.act('');
create temp table t as select (select id from candidates where employee_code='91001') g, (select id from candidates where employee_code='90001') fo;
grant all on t to public;
create or replace function pg_temp.start_exit() returns void language sql security definer as $$ update candidates set status='active',is_enabled=true,offboarded_at=null,
  offboarding_details=jsonb_build_object('collection_status','pending','pending_collection_fo_id',(select id from candidates where employee_code='90001'),'date_of_offboarding','2026-12-28') where employee_code='91001' $$;

-- 11. Exit.
select pg_temp.start_exit();
set role authenticated;
select pg_temp.act('90014');
select pg_temp.err('payroll cannot cancel an exit', format('select exit_cancel(%L)',(select g from t)), 'Only the HR and Recruitment%');
select pg_temp.act('90001');
select pg_temp.err('a field officer cannot close it early', format('select exit_close_now(%L)',(select g from t)), 'Only the HR and Recruitment%');
select pg_temp.act('90012');
select pg_temp.err('HR cancels without a reason', format('select exit_cancel(%L)',(select g from t)), 'NO ERROR');
reset role;
select pg_temp.ok('the guard stays active, exit history kept', (select status='active' and is_enabled and not no_hire and offboarding_details->>'collection_status' is null and offboarding_details ? 'last_cancelled_exit' from candidates where employee_code='91001'));
select pg_temp.ok('the officer is told', exists(select 1 from notifications where type='own_exit_update' and title like 'Exit cancelled%' and user_id=(select x.id from auth.users x join candidates c on x.email='phone-'||c.mobile||'@radiantguard.local' where c.employee_code='90001')));
select pg_temp.act('90012');
select pg_temp.err('nothing left to cancel', format('select exit_cancel(%L)',(select g from t)), '%no exit in progress');
select pg_temp.start_exit();
select pg_temp.err('HR closes it before the uniform is back', format('select exit_close_now(%L)',(select g from t)), 'NO ERROR');
select pg_temp.ok('the guard is out, uniform still to collect', (select status='inactive' and not is_enabled and offboarded_at is not null and offboarding_details->>'collection_status'='after_exit' from candidates where employee_code='91001'));

-- 12. Notices.
create or replace function pg_temp.note(_as text) returns text language sql security definer as $$ select format('insert into notifications(user_id,actor_id,type,title,message) values(%L,%s,''test'',''T'',''M'')', (select x.id from auth.users x join candidates c on x.email='phone-'||c.mobile||'@radiantguard.local' where c.employee_code='90010'), _as) $$;
create temp table n as select pg_temp.note('auth.uid()') own, pg_temp.note('null') nobody; grant all on n to public;
set role authenticated;
select pg_temp.act('91002');
select pg_temp.err('a guard cannot send a notice', (select own from n), '%row-level security%');
select pg_temp.err('a guard cannot send one without a name', (select nobody from n), '%row-level security%');
select pg_temp.act('90020');
select pg_temp.err('a driver cannot', (select own from n), '%row-level security%');
select pg_temp.act('90019');
select pg_temp.err('a branch manager can', (select own from n), 'NO ERROR');
select pg_temp.act('90001');
select pg_temp.err('a field officer can', (select own from n), 'NO ERROR');
select pg_temp.act('90012');
select pg_temp.err('HR can', (select own from n), 'NO ERROR');
select pg_temp.err('HR cannot send one without a name', (select nobody from n), '%row-level security%');
reset role;

-- 14. Contract role change.
select pg_temp.act('');
create temp table r as select r.id, r.contract_id, k.unit_id, r.components, r.gross, u.code from contract_resources r join client_contracts k on k.id=r.contract_id join units u on u.id=k.unit_id where u.code in ('CLI9004','CLI9005','CLI9006') and k.status='active';
grant all on r to public;
delete from final_invoice_units where unit_id in (select unit_id from r);
create or replace function pg_temp.patch(_c text, _add numeric) returns jsonb language sql as $$ select jsonb_build_object('components', jsonb_set(components,'{0,amount}',to_jsonb((components->0->>'amount')::numeric+_add)), 'gross', gross+_add) from r where code=_c $$;
create or replace function pg_temp.basic(_j jsonb) returns numeric language sql as $$ select (_j->0->>'amount')::numeric $$;
insert into final_invoice_units(final_invoice_id,unit_id,period_start,period_end) select (select final_invoice_id from final_invoice_units limit 1), unit_id, date_trunc('month',now())::date - interval '1 month', date_trunc('month',now())::date - 1 from r where code in ('CLI9004','CLI9005');
select pg_temp.act('90010');
select pg_temp.ok('no dated rate: only the invoiced role asks', (select bool_and(e.closed = (r.code<>'CLI9006')) and bool_and(e.same_as_rate) from r cross join lateral contract_role_change_effect(r.contract_id) e where e.resource_id=r.id), (select string_agg(r.code||e.closed,' ') from r cross join lateral contract_role_change_effect(r.contract_id) e where e.resource_id=r.id));
select pg_temp.ok('the made invoice is listed', (select jsonb_array_length(invoices)=1 and first_open=date_trunc('month',now())::date from r cross join lateral contract_role_change_effect(r.contract_id) e where e.resource_id=r.id and code='CLI9004'));
select pg_temp.ok('no dated rate: existing invoices use the role itself', contract_role_change_apply((select id from r where code='CLI9004'),'current',pg_temp.patch('CLI9004',100))='role');
select contract_role_change_apply((select id from r where code='CLI9004'),'next',pg_temp.patch('CLI9004',500)) is not null;
select pg_temp.ok('next invoice: new rate from the first open day', (select v.effective_from=date_trunc('month',now())::date and pg_temp.basic(v.components)=pg_temp.basic(r.components)+500 from contract_rate_revisions v join r on r.id=v.resource_id where code='CLI9004' and v.status='approved'));
select pg_temp.ok('the invoiced month keeps the old rate', (select pg_temp.basic(v.components)=pg_temp.basic(r.components) from contract_rate_revisions v join r on r.id=v.resource_id where code='CLI9004' and v.status='expired' and v.effective_to=date_trunc('month',now())::date-1), (select string_agg(v.status||v.effective_from||coalesce(v.effective_to::text,'-'),' ') from contract_rate_revisions v join r on r.id=v.resource_id where code='CLI9004'));
select pg_temp.ok('the role now shows the new rate', (select pg_temp.basic(x.components)=pg_temp.basic(r.components)+500 from contract_resources x join r using(id) where code='CLI9004'));
select contract_role_change_apply((select id from r where code='CLI9004'),'current',pg_temp.patch('CLI9004',700)) is not null;
select pg_temp.ok('a later change goes into the dated rate that bills', (select pg_temp.basic(v.components)=pg_temp.basic(r.components)+700 from contract_rate_revisions v join r on r.id=v.resource_id where code='CLI9004' and v.status='approved'));
select pg_temp.ok('role and rate differ: the person is sent to the rate', (select not same_as_rate and rate_from is not null from r cross join lateral contract_role_change_effect(r.contract_id) e where e.resource_id=r.id and code='CLI9004'));
select contract_role_change_apply((select id from r where code='CLI9005'),'next','{"ot_basis":"hourly","ot_hourly_rate":111,"ot_multiplier":1,"ot_formula":null,"ot_hourly_esic":0,"ot_esi":false}') is not null;
select pg_temp.ok('OT from the next invoice: earlier month keeps its OT', (select bool_and(case v.status when 'approved' then v.ot_hourly_rate=111 else v.ot_hourly_rate is distinct from 111 end) and count(*)=2 from contract_rate_revisions v join r on r.id=v.resource_id where code='CLI9005'));
select pg_temp.err('unknown field refused', format('select contract_role_change_apply(%L,''current'',''{"quantity":9}'')',(select id from r where code='CLI9006')), 'Unknown rate field');
set role authenticated;
select pg_temp.act('90020');
select pg_temp.err('transport cannot change a rate', format('select contract_role_change_apply(%L,''next'',''{"gross":1}'')',(select id from r where code='CLI9006')), 'You do not have permission%');
select pg_temp.err('transport cannot read the check', format('select * from contract_role_change_effect(%L)',(select contract_id from r where code='CLI9006')), 'You cannot open this contract');
reset role;
