-- "?" help finder: each guide's step titles/text/tips (English + Hindi) so plain-language questions find it.
alter table public.training_modules add column if not exists search_text text not null default '';
