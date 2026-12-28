-- Owner's answers of 28-Dec on made-up people (private test copy only): approved attendance stays fixed, one place at a time,
-- documents to Recruitment only, assets for leadership only. Run inside a transaction that is rolled back.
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

-- 1. Approved sheet: guard 91005 is approved at CLI9002; now he gets MORE days at the open site CLI9005.
select pg_temp.act('');
create temp table before_ as select e.id, e.code, e.ot_hours, e.is_reliever from attendance_entries e join units u on u.id=e.unit_id
 where u.code='CLI9002' and e.candidate_id=(select id from candidates where employee_code='91005');
insert into attendance_entries(unit_id,candidate_id,designation_id,shift_hours,entry_date,code,ot_hours)
 select (select id from units where code='CLI9005'), c.id, (select designation_id from attendance_entries e join units u on u.id=e.unit_id where u.code='CLI9005' limit 1), 0, d::date, 'P', 0
   from candidates c, generate_series(date '2026-11-21', date '2026-12-20', interval '1 day') d where c.employee_code='91005';
select pg_temp.ok('approved marks did not change', not exists(select 1 from before_ b left join attendance_entries e on e.id=b.id where (e.code,e.ot_hours,e.is_reliever) is distinct from (b.code,b.ot_hours,b.is_reliever)));
select pg_temp.ok('same day is OT at the second site, never Present twice', count(*)=0, count(*)::text) from attendance_entries a join units u on u.id=a.unit_id and u.code='CLI9005'
  join before_ b on true join attendance_entries x on x.id=b.id and x.entry_date=a.entry_date and x.code='P' where a.candidate_id=x.candidate_id and a.code='P';
select pg_temp.ok('payroll-days limit change leaves the approved sheet', (select rebalance_attendance_present_cap(r.contract_id, r.designation_id, r.payroll_day_base_id)
  from contract_resources r join client_contracts k on k.id=r.contract_id join units u on u.id=k.unit_id where u.code='CLI9002' and k.status='active' limit 1)=0);

-- 2. One place at a time (saved by a person): regular + one OT place is fine, a third place is refused.
update attendance_sheets set status='draft' where unit_id in (select id from units where code in('CLI9003','CLI9004'));
select pg_temp.act('90010');
create temp table w as select c.id cand, (select max(g)::date from generate_series(date '2026-12-01', (now() at time zone 'Asia/Kolkata')::date, interval '1 day') g where not exists (select 1 from attendance_entries e where e.candidate_id=c.id and e.entry_date=g::date)) d from candidates c where employee_code='91018';
create or replace function pg_temp.mark(_site text, _code text, _ot numeric) returns text language sql as $$ select pg_temp.fails(format(
 'insert into attendance_entries(unit_id,candidate_id,designation_id,shift_hours,entry_date,code,ot_hours) select u.id,%L,(select designation_id from attendance_entries where unit_id=u.id limit 1),0,%L,%L,%s from units u where u.code=%L',
 (select cand from w),(select d from w),_code,_ot,_site)) $$;
select pg_temp.ok('first place', x='NO ERROR', x) from (select pg_temp.mark('CLI9005','P',0) x) q;
select pg_temp.ok('OT at a second place', pg_temp.mark('CLI9003','',1)='NO ERROR');
select pg_temp.ok('third place refused', x like '%not a third%', x) from (select pg_temp.mark('CLI9004','P',0) x) q;
select pg_temp.ok('absent at a third place is fine', pg_temp.mark('CLI9004','A',0)='NO ERROR');

-- 3. Changing approved attendance: leadership only.
select pg_temp.act('90012');
select pg_temp.ok('HR cannot open a revised copy', x like 'Only leadership%', x) from (select pg_temp.fails('update attendance_sheets set amendment_status=''open'' where unit_id=(select id from units where code=''CLI9001'') and status=''approved''') x) q;
select pg_temp.ok('HR can ask with a correction', x='NO ERROR', x) from (select pg_temp.fails('select attendance_correction_start(id, ''2026-11-21'', ''2026-12-20'') from units where code=''CLI9002''') x) q;
select pg_temp.act('90011');
select pg_temp.ok('leadership can open a revised copy', x='NO ERROR', x) from (select pg_temp.fails('update attendance_sheets set amendment_status=''open'' where unit_id=(select id from units where code=''CLI9001'') and status=''approved''') x) q;

-- 4. Documents: only the Recruitment department.
select pg_temp.act('');
create temp table seen0 as select id from notifications;
update employee_document_receipts set review_status='verified' where review_status='submitted';
select pg_temp.act('91007');
insert into employee_document_receipts(candidate_id,document_key,file_path,file_name) select id,'photo','followup/test/x.jpg','x.jpg' from candidates where employee_code='91007';
select pg_temp.act('');
select pg_temp.ok('nobody in Recruitment: only the Super Admin is told', string_agg(distinct c.employee_code,',')='90010', string_agg(distinct c.employee_code,',')) from notifications n join auth.users u on u.id=n.user_id join candidates c on u.email='phone-'||c.mobile||'@radiantguard.local' where n.type='document_submitted' and n.id not in(select id from seen0);
update candidates set department_id=(select id from departments where name='Recruitment') where employee_code='90013';
truncate seen0; insert into seen0 select id from notifications;
select pg_temp.act('91008');
insert into employee_document_receipts(candidate_id,document_key,file_path,file_name) select id,'photo','followup/test/y.jpg','y.jpg' from candidates where employee_code='91008';
select pg_temp.act('');
select pg_temp.ok('with Recruitment staffed: only Recruitment is told', string_agg(distinct c.employee_code,',')='90013', string_agg(distinct c.employee_code,',')) from notifications n join auth.users u on u.id=n.user_id join candidates c on u.email='phone-'||c.mobile||'@radiantguard.local' where n.type='document_submitted' and n.id not in(select id from seen0);
create temp table res(code text, items int, pend int);
do $$ declare c text; begin foreach c in array array['90013','90012','90011','90018','90014','90010','90020','90022'] loop
  perform pg_temp.act(c); insert into res select c,(select count(*) from document_review_items()),(select count(*) from pending_overview() where kind='documents'); end loop; end $$;
select pg_temp.ok('recruiter sees the list, '||code||' '||items||'/'||pend, case code when '90013' then items=2 and pend=1 when '90010' then items=2 and pend=0 else items=0 and pend=0 end) from res;
select pg_temp.act('90012');
select pg_temp.ok('HR cannot decide', x like 'You cannot verify%', x) from (select pg_temp.fails('select doc_review(''file'', id, true) from employee_document_receipts where review_status=''submitted'' limit 1') x) q;
select pg_temp.act('90013');
select pg_temp.ok('recruiter can reject', x='NO ERROR', x) from (select pg_temp.fails('select doc_review(''file'', id, false, ''Photo is not clear'') from employee_document_receipts where review_status=''submitted'' and file_name=''y.jpg''') x) q;
select pg_temp.ok('recruiter kept the HR access', current_user_module_access('employees','edit') and current_user_module_access('attendance','edit') and current_user_module_access('recruitment','edit'));

-- 5. Assets: leadership and Super Admin only (the "admin" role too follows this).
create temp table ar(code text, can boolean);
do $$ declare c text; begin foreach c in array array['90010','90011','90020','90018','90021','90022','90015','90012'] loop
  perform pg_temp.act(c); insert into ar select c, current_user_module_access('assets','view'); end loop; end $$;
select pg_temp.ok('assets '||code, can=(code in('90010','90011'))) from ar;
select pg_temp.act('');
update candidates set role_key='admin' where employee_code='90018';
select pg_temp.act('90018');
select pg_temp.ok('admin role: no assets, other modules stay', not current_user_module_access('assets','view') and current_user_module_access('employees','view'));

-- 6. Assigned duties: only a real overlap of hours clashes.
select pg_temp.ok('day 08-20 and evening 20-24 do not clash', not duty_times_clash('2026-12-29','2026-12-29','08:00',12,'2026-12-29','2026-12-29','20:00',4));
select pg_temp.ok('08-20 and 18-22 clash', duty_times_clash('2026-12-29','2026-12-29','08:00',12,'2026-12-29','2026-12-29','18:00',4));
select pg_temp.ok('night 20-08 clashes with next morning 07-15', duty_times_clash('2026-12-29','2026-12-29','20:00',12,'2026-12-30','2026-12-30','07:00',8));
select pg_temp.ok('night 20-08 then next morning 08-16 is fine', not duty_times_clash('2026-12-29','2026-12-29','20:00',12,'2026-12-30','2026-12-30','08:00',8));
select pg_temp.ok('no start time takes the whole day', duty_times_clash('2026-12-29','2026-12-29',null,12,'2026-12-29','2026-12-29','20:00',4));
