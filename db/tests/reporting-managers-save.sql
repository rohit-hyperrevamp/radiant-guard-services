-- save_reporting_managers: one step, always exactly one main manager; rolled back by the runner.
do $$
declare p uuid; a uuid; b uuid; c uuid; n int; m uuid;
begin
  select id into p from candidates where status='active' order by id limit 1;
  select id into a from candidates where id<>p and status='active' order by id limit 1;
  select id into b from candidates where id not in (p,a) and status='active' order by id limit 1;
  select id into c from candidates where id not in (p,a,b) and status='active' order by id limit 1;
  delete from candidate_reporting_managers where candidate_id=p;
  perform save_reporting_managers(p, array[b,a], null);
  select manager_id into m from candidate_reporting_managers where candidate_id=p and is_primary; assert m=b, 'first pick is the main manager';
  perform save_reporting_managers(p, array[a,b], a);
  select manager_id into m from candidate_reporting_managers where candidate_id=p and is_primary; assert m=a, 'main manager changed';
  perform save_reporting_managers(p, array[b,c], null);
  select count(*) into n from candidate_reporting_managers where candidate_id=p and is_primary; assert n=1, 'taking off the main manager leaves another as main';
  select count(*) into n from candidate_reporting_managers where candidate_id=p; assert n=2, 'list replaced';
  select manager_id into m from candidate_reporting_managers where candidate_id=p and is_primary;
  assert (select reports_to from candidates where id=p)=m, 'reports_to follows';
  begin perform save_reporting_managers(p, array[p], null); raise exception 'self allowed'; exception when others then assert sqlerrm like 'A person cannot%', sqlerrm; end;
  perform save_reporting_managers(p, '{}', null);
  assert not exists(select 1 from candidate_reporting_managers where candidate_id=p), 'empty list';
  raise notice 'reporting-managers-save PASS';
end $$;
