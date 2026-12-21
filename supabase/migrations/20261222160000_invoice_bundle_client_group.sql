-- Invoice bundles are shown client first (owner 22-Dec): BFL, L&T Finance … → that client's bundles.
alter table public.invoice_bundles add column if not exists client_group text not null default '';
update public.invoice_bundles set client_group = 'BFL', name = regexp_replace(name, '^BFL\s+', '')
 where source = 'bfl-annexure-nov-2026' and client_group = '';
create index if not exists invoice_bundles_client_group_idx on public.invoice_bundles (client_group);
