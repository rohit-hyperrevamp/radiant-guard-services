-- Saving an employee's sites keeps duty hours and second lines; only what changed is written.
do $$
declare c uuid; u uuid[]; d uuid[]; n int; h int; r record;
begin
  select id into c from candidates where role_key='guard' and status='active' order by id limit 1;
  select array_agg(id) into u from (select id from units order by id limit 3) x;
  select array_agg(id) into d from (select id from designations order by id limit 3) x;
  delete from candidate_units where candidate_id=c;
  insert into candidate_units(candidate_id,unit_id,designation_id,is_primary,sort_order,shift_hours) values (c,u[1],d[1],true,0,12);
  insert into candidate_units(candidate_id,unit_id,designation_id,is_primary,is_reliever,sort_order,shift_hours) values (c,u[2],d[1],false,true,1,12),(c,u[2],d[2],false,true,2,8);
  -- nothing changed, one site added
  perform save_employee_postings(c, jsonb_build_array(jsonb_build_object('unit_id',u[1],'designation_id',d[1],'changed',false),jsonb_build_object('unit_id',u[2],'designation_id',d[1],'changed',false),jsonb_build_object('unit_id',u[3],'designation_id',d[3],'changed',true)),'{}');
  select count(*), count(shift_hours) into n,h from candidate_units where candidate_id=c;
  if n<>4 or h<>3 then raise exception 'FAIL kept lines: % rows, % with hours',n,h; end if;
  -- other main site
  perform save_employee_postings(c, jsonb_build_array(jsonb_build_object('unit_id',u[2],'designation_id',d[1],'changed',false),jsonb_build_object('unit_id',u[1],'designation_id',d[1],'changed',false),jsonb_build_object('unit_id',u[3],'designation_id',d[3],'changed',false)),'{}');
  select count(*) filter(where is_primary), count(*) filter(where is_primary and unit_id=u[2] and shift_hours=12) into n,h from candidate_units where candidate_id=c;
  if n<>1 or h<>1 then raise exception 'FAIL main site: % main, % right',n,h; end if;
  -- changed post that already has a line there, and one site taken off
  perform save_employee_postings(c, jsonb_build_array(jsonb_build_object('unit_id',u[2],'designation_id',d[2],'changed',true),jsonb_build_object('unit_id',u[1],'designation_id',d[3],'changed',true)),array[u[3]]);
  select count(*) into n from candidate_units where candidate_id=c;
  if n<>2 then raise exception 'FAIL removed: % rows',n; end if;
  select * into r from candidate_units where candidate_id=c and is_primary;
  if r.unit_id<>u[2] or r.designation_id<>d[2] or r.shift_hours<>8 then raise exception 'FAIL post change %',r; end if;
  select * into r from candidate_units where candidate_id=c and unit_id=u[1];
  if r.designation_id<>d[3] or r.shift_hours is not null then raise exception 'FAIL second post %',r; end if;
  raise notice 'PASS employee-postings-save';
end $$;
