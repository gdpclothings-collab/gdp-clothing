begin;
create table private.quote_receipts (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  lead_id uuid unique not null references public.sales_leads(id) on delete cascade deferrable initially deferred
);
alter table private.quote_receipts enable row level security;
revoke all on private.quote_receipts from public, anon, authenticated;

-- Small review copies only. No externally addressable file paths or upload grants.
create table public.quote_previews (
  lead_id uuid references public.sales_leads(id) on delete cascade,
  position smallint check (position between 1 and 6),
  jpeg_base64 text not null check (length(jpeg_base64) between 4 and 200000),
  consent_at timestamptz not null default now(),
  primary key (lead_id, position)
);
alter table public.quote_previews enable row level security;
revoke all on public.quote_previews from public, anon, authenticated;
grant select on public.quote_previews to authenticated;
create policy quote_review on public.quote_previews for select to authenticated
  using ((select public.is_admin()) and (select auth.jwt()->>'aal') = 'aal2');
create policy quote_admin_only on public.sales_leads as restrictive for all to anon, authenticated
  using ((select public.is_admin()) and (select auth.jwt()->>'aal') = 'aal2')
  with check ((select public.is_admin()) and (select auth.jwt()->>'aal') = 'aal2');

create function public.accept_quote(p_token text, p_hash text, p_lead jsonb, p_previews text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  receipt uuid;
  item public.sales_leads;
begin
  insert into private.quote_receipts values (p_token,p_hash,gen_random_uuid())
    on conflict (token_hash) do nothing returning lead_id into receipt;
  if not found then
    select lead_id into receipt from private.quote_receipts
      where token_hash=p_token and payload_hash=p_hash;
    return receipt;
  end if;
  item := jsonb_populate_record(null::public.sales_leads,p_lead);
  insert into public.sales_leads(id,customer_name,customer_email,customer_phone,business_name,
    order_type,garment_type,quantity,artwork_ready,deadline,budget_range,preferred_contact,
    notes,source,utm_source,utm_medium,utm_campaign,referrer,lead_score,priority,status)
  values (receipt,item.customer_name,item.customer_email,item.customer_phone,item.business_name,
    item.order_type,item.garment_type,item.quantity,item.artwork_ready,item.deadline,item.budget_range,
    item.preferred_contact,item.notes,item.source,item.utm_source,item.utm_medium,item.utm_campaign,
    item.referrer,item.lead_score,item.priority,'new');
  insert into public.quote_previews(lead_id,position,jpeg_base64)
    select receipt,n,preview from unnest(p_previews) with ordinality as t(preview,n);
  return receipt;
end;
$$;
revoke all on function public.accept_quote(text,text,jsonb,text[]) from public,anon,authenticated;
grant execute on function public.accept_quote(text,text,jsonb,text[]) to service_role;
commit;
