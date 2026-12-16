-- Phone-app training videos (owner 17-Dec): My Training shows "Phone app videos" (platform mobile)
-- or "Computer guides" (desktop, the default for every existing guide). Videos are mp4 files in the
-- private training bucket (<role>/videos/…) read through the same signed links and RLS.
alter table public.training_modules
  add column if not exists platform text not null default 'desktop',
  add column if not exists duration_seconds integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'training_modules_platform_check') then
    alter table public.training_modules add constraint training_modules_platform_check check (platform in ('mobile','desktop'));
  end if;
end $$;
