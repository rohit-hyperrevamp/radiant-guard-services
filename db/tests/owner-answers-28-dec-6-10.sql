-- Owner's answers 6-10 of 28-Dec on made-up people (private test copy only; run in a transaction that is rolled back):
-- no post = no submit, purchase orders need a price and another store person, OT only from an OT duty.
create or replace function pg_temp.act(_code text) returns void language plpgsql as $$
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
create temp table t as select (now() at time zone 'Asia/Kolkata')::date today, (select id from candidates where employee_code='91001') g, (select id from units where code='CLI9001') home, (select id from units where code='CLI9003') other,
  (select r.designation_id from contract_resources r join client_contracts k on k.id=r.contract_id join units u on u.id=k.unit_id where u.code='CLI9003' and k.status='active' limit 1) role;
grant all on t to public;

-- 7. No post, no submit.
update attendance_sheets set status='draft' where unit_id=(select other from t);
create temp table sh as select s.* from attendance_sheets s where s.unit_id=(select other from t) order by period_end desc limit 1;
create temp table e1 as select id, designation_id from attendance_entries where unit_id=(select other from t) and entry_date between (select period_start from sh) and (select period_end from sh) and code='P' limit 1;
update attendance_entries set designation_id=null where id=(select id from e1);
select pg_temp.act('90010');
select pg_temp.err('sheet with a person without a post is refused', format('update attendance_sheets set status=''submitted'' where id=%L',(select id from sh)), 'NO_POST:%1 day(s)%');
select pg_temp.err('approving is refused too', format('update attendance_sheets set status=''approved'' where id=%L',(select id from sh)), 'NO_POST:%');
update attendance_entries set designation_id=(select designation_id from e1) where id=(select id from e1);
select pg_temp.err('with the post chosen it is submitted', format('update attendance_sheets set status=''submitted'' where id=%L',(select id from sh)), 'NO ERROR');

-- 10. Purchase orders.
select pg_temp.act('');
insert into candidates select (jsonb_populate_record(c, jsonb_build_object('id',gen_random_uuid(),'employee_code','90029','full_name','Test Store Two','mobile','9000000129'))).* from candidates c where employee_code='90021';
insert into auth.users(id,email) values(gen_random_uuid(),'phone-9000000129@radiantguard.local');
create temp table po(id uuid); grant all on po to public;
insert into inv_warehouses(warehouse_code,name,is_default) values('Test Store','Test Store',true);
insert into inv_vendors(vendor_code,name) values('T-1','Test Vendor');
insert into inv_items(item_code,name) values('T-1','Test Shirt');
create or replace function pg_temp.po(_price text, _id uuid default null) returns jsonb language sql as $$ select jsonb_build_object('id',_id,'vendor_id',(select id from inv_vendors where vendor_code='T-1'),'warehouse_id',(select id from inv_warehouses limit 1),
  'lines',jsonb_build_array(jsonb_build_object('item_id',(select id from inv_items where item_code='T-1'),'size_value','','ordered_qty',10,'unit_price',_price))) $$;
select pg_temp.act('90021');
select pg_temp.err('no price, no save', format('select inv_po_save(%L)', pg_temp.po(null)), 'Type the price per piece for Test Shirt%');
select pg_temp.err('zero price, no save', format('select inv_po_save(%L)', pg_temp.po('0')), 'Type the price per piece%');
insert into po select inv_po_save(pg_temp.po('250'));
select pg_temp.ok('the store person''s typed price is kept', (select grand_total from inv_po_money where po_id=(select id from po))=2500);
select inv_po_save(pg_temp.po(null,(select id from po))) is null;
select pg_temp.ok('blank price on an edit keeps the saved one', (select grand_total from inv_po_money where po_id=(select id from po))=2500);
select pg_temp.ok('a small order waits for approval too', inv_po_submit((select id from po))='pending_approval');
select pg_temp.err('the maker cannot approve', format('select inv_po_decide(%L,true)',(select id from po)), 'You made this order%');
select pg_temp.act('90011');
select pg_temp.err('leadership outside the store cannot approve', format('select inv_po_decide(%L,true)',(select id from po)), 'Only the store team%');
select pg_temp.act('90020');
select pg_temp.ok('a driver sees nothing of the prices', inv_po_decision((select id from po)) is null);
select pg_temp.act('90029');
select pg_temp.ok('the other store person sees the prices to check', (inv_po_decision((select id from po))->>'can_decide')::boolean and (inv_po_decision((select id from po))->>'total')::numeric=2500);
select pg_temp.err('and approves', format('select inv_po_decide(%L,true)',(select id from po)), 'NO ERROR');
select pg_temp.ok('the order is open', (select status from inv_purchase_orders where id=(select id from po))='open');

-- 6. OT only from an OT duty.
select pg_temp.act('');
insert into candidate_units(candidate_id,unit_id,is_reliever,is_primary) select (select id from candidates where employee_code='90001'), other, false, false from t on conflict do nothing;
delete from self_attendance_punches where candidate_id=(select g from t) and punch_date>=(select today-1 from t);
delete from attendance_entries where candidate_id=(select g from t) and entry_date=(select today from t);
insert into self_attendance_punches(candidate_id,unit_id,punch_date,check_in_at) select g,home,today,now()-interval '11 hours' from t;
select pg_temp.ok('start of duty writes P', (select code='P' and ot_hours=0 from attendance_entries e,t where e.candidate_id=g and e.entry_date=today and e.unit_id=home));
create or replace function pg_temp.assign(_from time, _ot int) returns text language sql as $$ select format('select duty_assign(_candidate=>%L,_unit=>%L,_date=>%L,_shift=>''night'',_start=>%L,_designation=>%L,_is_ot=>true,_ot_hours=>%s)',g,other,today,_from,role,coalesce(_ot::text,'null')) from t $$;
select pg_temp.act('91001');
select pg_temp.err('a guard cannot give himself OT', pg_temp.assign('20:00',4), 'You can send duties only%');
select pg_temp.act('90001');
select pg_temp.err('OT hours must be chosen', pg_temp.assign('20:00',null), 'Choose how many hours%');
select pg_temp.err('not more than one duty', pg_temp.assign('20:00',9), 'Choose how many hours%');
create temp table d(id uuid); grant all on d to public;
insert into d select duty_assign(_candidate=>g,_unit=>other,_date=>today,_shift=>'night',_start=>(now() at time zone 'Asia/Kolkata')::time,_designation=>role,_is_ot=>true,_ot_hours=>4) from t;
select pg_temp.act('91001');
select pg_temp.ok('nothing to start before he accepts', my_ot_duty() is null);
select duty_assignment_respond((select id from d), true);
select pg_temp.ok('the OT duty shows on his dashboard', my_ot_duty()->>'unit_code'='CLI9003' and (my_ot_duty()->>'regular_open')::boolean, my_ot_duty()::text);
select pg_temp.ok('his own list says OT', (select is_ot and ot_hours=4 from duty_assignments_list('mine') where id=(select id from d)));
select pg_temp.err('normal duty must end first', format('select ot_duty_start(%L)',(select id from d)), 'End your normal duty first%');
select pg_temp.act('');
update self_attendance_punches set check_out_at=now() where candidate_id=(select g from t) and punch_date=(select today from t);
select pg_temp.ok('11 hours on an 8 hour duty is P without OT', (select code='P' and ot_hours=0 from attendance_entries e,t where e.candidate_id=g and e.entry_date=today and e.unit_id=home), (select code||ot_hours from attendance_entries e,t where e.candidate_id=g and e.entry_date=today and e.unit_id=home));
select pg_temp.act('91001');
select pg_temp.err('no photo, no start', format('select ot_duty_start(%L,18.8,74.1,10)',(select id from d)), 'A photo is required%');
select pg_temp.act('');
insert into storage.objects(bucket_id,name) select 'attendance-selfies', g||'/ot.jpg' from t;
select pg_temp.act('91001');
select pg_temp.err('far from the site, no start', format('select ot_duty_start(%L,18.6004,73.9001,10,%L)',(select id from d),(select g||'/ot.jpg' from t)), 'You are % m from%');
select pg_temp.err('at the site it starts', format('select ot_duty_start(%L,18.8,74.1,10,%L)',(select id from d),(select g||'/ot.jpg' from t)), 'NO ERROR');
select pg_temp.err('a double tap is harmless', format('select ot_duty_start(%L,18.8,74.1,10,%L)',(select id from d),(select g||'/ot.jpg' from t)), 'NO ERROR');
select pg_temp.err('no normal duty while the OT runs', format('insert into self_attendance_punches(candidate_id,unit_id,punch_date,check_in_at,check_in_lat,check_in_lng) values(%L,%L,%L,now(),18.6,73.9)',(select g from t),(select home from t),(select today+1 from t)), '%End your OT duty first%');
select pg_temp.act('');
update ot_duty_punches set in_at=now()-interval '6 hours' where assignment_id=(select id from d);
select pg_temp.act('91001');
select pg_temp.err('it ends', format('select ot_duty_end(%L,18.8,74.1,10,%L)',(select id from d),(select g||'/ot.jpg' from t)), 'NO ERROR');
select pg_temp.err('it cannot end twice', format('select ot_duty_end(%L,18.8,74.1,10,%L)',(select id from d),(select g||'/ot.jpg' from t)), 'This OT duty is not running');
select pg_temp.act('');
select pg_temp.ok('6 hours on a 4 hour OT duty = half a duty of OT at that site', (select sum(ot_hours)=0.5 and count(*)=1 and max(code)='' from attendance_entries e,t where e.candidate_id=g and e.entry_date=today and e.unit_id=other), (select string_agg(code||'/'||ot_hours,',') from attendance_entries e,t where e.candidate_id=g and e.entry_date=today and e.unit_id=other));
update self_attendance_punches set check_out_at=now()+interval '1 minute' where candidate_id=(select g from t) and punch_date=(select today from t);
select pg_temp.ok('a later correction of the normal duty leaves the OT', (select sum(ot_hours)=0.5 from attendance_entries e,t where e.candidate_id=g and e.entry_date=today));
select pg_temp.act('91002'); set local role authenticated;
select pg_temp.ok('another guard cannot read it', count(*)=0) from ot_duty_punches;
select pg_temp.err('nobody writes it directly', 'insert into ot_duty_punches(assignment_id,candidate_id,unit_id,punch_date) select id,candidate_id,unit_id,duty_date from duty_assignments', 'permission denied%');
reset role;
