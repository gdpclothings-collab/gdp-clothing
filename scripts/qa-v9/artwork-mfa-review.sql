-- Candidate for separate review only. Do not install automatically.
begin;
set local lock_timeout = '2s';
create policy gdp_private_artwork_admin_mfa on storage.objects
as restrictive for all to authenticated
using (
 bucket_id not in ('artwork-production','customer-uploads','dtf-artwork','design-proofs')
 or not (select public.is_admin())
 or coalesce((select auth.jwt()->>'aal')='aal2',false)
)
with check (
 bucket_id not in ('artwork-production','customer-uploads','dtf-artwork','design-proofs')
 or not (select public.is_admin())
 or coalesce((select auth.jwt()->>'aal')='aal2',false)
);
commit;
