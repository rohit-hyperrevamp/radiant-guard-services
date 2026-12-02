-- Applied 03-Dec-2026 (owner: the 55 redundant Bank of Baroda sites are inactive, so they must not show among active clients;
-- the Clients page lists inactive ones under Inactive). Follows 20261203_bob_redundant_sites_removed_sep.sql (contracts ended
-- 31-Aug-2026, September data removed). units.status set to 'inactive'. Backup: backup_bob_redundant_units_20261203.
begin;
create table backup_bob_redundant_units_20261203 as
  select id, code, name, status, now() backed_up_at from public.units
  where code in ('CLI1022','CLI1035','CLI1036','CLI2655','CLI2656','CLI2657','CLI2658','CLI2659','CLI2660','CLI2661','CLI2662','CLI2663','CLI2665','CLI2666','CLI2668','CLI2676','CLI2677','CLI2678','CLI2679','CLI2680','CLI2681','CLI2682','CLI2683','CLI2701','CLI2702','CLI2703','CLI2704','CLI2705','CLI2706','CLI2707','CLI2714','CLI2822','CLI2823','CLI2825','CLI2827','CLI2829','CLI2830','CLI2831','CLI2833','CLI2834','CLI2835','CLI3031','CLI3098','CLI3297','CLI3422','CLI3783','CLI3828','CLI3873','CLI3874','CLI3875','CLI3876','CLI4016','CLI4119','CLI4389','CLI4473');
alter table backup_bob_redundant_units_20261203 enable row level security;
revoke all on backup_bob_redundant_units_20261203 from anon, authenticated;
update public.units u set status='inactive', updated_at=now() from backup_bob_redundant_units_20261203 b where u.id=b.id and u.status <> 'inactive';
select nextval('public.charter_units_gen_seq');
commit;
