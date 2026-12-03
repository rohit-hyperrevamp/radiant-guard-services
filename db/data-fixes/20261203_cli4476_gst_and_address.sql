-- Applied 03-Dec-2026 (owner: remove the L&T GST details from CLI4476 Gurukrupa Motors and fill the client's own).
-- Source: Radiant's own tax invoice to this client, MH-SEP26-27-3489 dated 23-Oct-2026 (Drive "Tax Invoice Gurukrupa Motoes Sep 2026.pdf"):
--   Party GURUKRUPA MOTORS PRIVATE LIMITED, Gat No 131 Salasar Complex, Nanded Road, Mauli Chowk, Village Kolpa, Tq & Dist Latur,
--   GSTIN 27AAFCG6419F1ZM, Maharashtra (27). PAN taken from the GSTIN; pin 413512 as on the sister site CLI4477 (same premises).
-- Replaces L&T Finance's GSTIN 36AABCL5046R1Z0 / PAN AABCL5046R and the Ghatkesar, Telangana address.
-- Backup: backup_cli4476_gst_address_20261203.
begin;
create table backup_cli4476_gst_address_20261203 as select u.*, now() backed_up_at from public.units u where code='CLI4476';
alter table backup_cli4476_gst_address_20261203 enable row level security;
revoke all on backup_cli4476_gst_address_20261203 from anon, authenticated;
update public.units set
  gst_number='27AAFCG6419F1ZM', pan_number='AAFCG6419F',
  location='Latur',
  billing_address1='Gat No 131, Salasar Complex, Nanded Road, Mauli Chowk, Village Kolpa, Tq. & Dist. Latur',
  billing_city='Latur', billing_district='Latur', billing_state='Maharashtra', billing_pincode='413512',
  shipping_address1='Gat No 131, Salasar Complex, Nanded Road, Mauli Chowk, Village Kolpa, Tq. & Dist. Latur',
  shipping_city='Latur', shipping_district='Latur', shipping_state='Maharashtra', shipping_pincode='413512',
  client_city='Latur', client_district='Latur', client_state='Maharashtra',
  updated_at=now()
where code='CLI4476';
select nextval('public.charter_units_gen_seq');
commit;
