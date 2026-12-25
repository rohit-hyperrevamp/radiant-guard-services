-- Every office log in / log out records the internet address it came from, also when that network is not
-- (yet) an allowed office network, so a second office line can be found and allowed. Rules unchanged.
do $$
declare f text; g text;
begin
  f := pg_get_functiondef('public.enforce_attendance_location_rule()'::regprocedure);
  if position('record the address' in f) = 0 then
    g := replace(f, '  NEW.check_in_via_network := false;', E'  NEW.check_in_via_network := false;\n  NEW.check_in_ip := host(_ip); -- record the address; it grants nothing');
    if g = f then raise exception 'log in rule not as expected'; end if;
    execute g;
  end if;
  f := pg_get_functiondef('public.enforce_attendance_checkout_location_rule()'::regprocedure);
  if position('record the address' in f) = 0 then
    g := replace(f, '  NEW.check_out_via_network := false;', E'  NEW.check_out_via_network := false;\n  NEW.check_out_ip := host(_ip); -- record the address; it grants nothing');
    if g = f then raise exception 'log out rule not as expected'; end if;
    execute g;
  end if;
end $$;
