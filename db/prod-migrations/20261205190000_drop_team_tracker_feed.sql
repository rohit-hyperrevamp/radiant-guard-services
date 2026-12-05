-- Owner decided not to live-sync the September tracker sheet (05-Dec-2026): remove the feed function, its key and config.
drop function if exists public.team_tracker_rows(date);
drop table if exists public.team_tracker_config;
