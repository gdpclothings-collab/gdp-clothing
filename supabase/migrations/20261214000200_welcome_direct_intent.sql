-- A signed PaymentIntent must also match the direct payment saved by payment-session.
-- Keep the Checkout Session path, campaign limits, locks and server-only grants.
begin;
alter table public.checkout_sessions add column if not exists direct_payment_intent_id text;
create or replace function public.redeem_welcome10_coupon(p_order_id uuid, p_signed_paid_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_discount public.discounts%rowtype;
  v_hold public.order_coupon_reservations%rowtype;
  v_existing public.coupon_redemptions%rowtype;
  v_redemption_id uuid;
begin
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or upper(btrim(coalesce(v_order.discount_code,''))) <> 'WELCOME10'
     or v_order.payment_status <> 'paid'
     or v_order.payment_mode not in ('live','test')
     or (nullif(btrim(coalesce(v_order.stripe_checkout_session_id,'')),'') is null
         and not exists (
           select 1 from public.checkout_sessions c
           where c.converted_order_id=v_order.id
             and c.status='converted'
             and c.stripe_checkout_session_id is null
             and c.direct_payment_intent_id=v_order.stripe_payment_intent_id
             and c.direct_payment_intent_id ~ '^pi_[a-zA-Z0-9_]+$'
         ))
     or nullif(btrim(coalesce(v_order.stripe_payment_intent_id,'')),'') is null
     or nullif(btrim(coalesce(v_order.customer_email,'')),'') is null then
    raise exception 'WELCOME_PAID_ORDER_NOT_VERIFIED';
  end if;

  select * into v_discount from public.discounts
  where code='WELCOME10' for update;
  -- Do not require active=true during redemption: paid reservations must
  -- still be honored if the shop pauses this campaign after checkout.
  if not found or v_discount.type <> 'percentage' or v_discount.value <> 10
     or v_discount.applies_to <> 'all' then
    raise exception 'WELCOME_CAMPAIGN_MISMATCH';
  end if;

  select * into v_existing from public.coupon_redemptions where order_id=p_order_id;
  if found then
    if v_existing.discount_id=v_discount.id then
      return jsonb_build_object('redeemed',true,'existing',true);
    end if;
    raise exception 'WELCOME_OTHER_COUPON_ALREADY_REDEEMED';
  end if;

  select * into v_hold from public.order_coupon_reservations where order_id=p_order_id for update;
  if not found or v_hold.discount_id<>v_discount.id or v_hold.status<>'active' then
    raise exception 'WELCOME_ACTIVE_RESERVATION_REQUIRED';
  end if;
  -- A signed Stripe event timestamp is supplied by the verified webhook, never
  -- by the customer. Delayed webhook delivery alone must not invalidate a
  -- payment completed before its reservation expired.
  if p_signed_paid_at is null or p_signed_paid_at < v_hold.created_at
     or p_signed_paid_at > v_hold.expires_at then
    raise exception 'WELCOME_PAID_OUTSIDE_RESERVATION_REVIEW_REQUIRED';
  end if;

  if exists (
    select 1 from public.orders prior
    where prior.id<>v_order.id
      and prior.payment_status in ('paid','refunded','partially_refunded')
      and (lower(btrim(prior.customer_email))=lower(btrim(v_order.customer_email))
           or (v_order.user_id is not null and prior.user_id=v_order.user_id))
  ) then
    raise exception 'WELCOME_NOT_FIRST_ORDER';
  end if;
  if exists (
    select 1 from public.coupon_redemptions redeemed
    join public.orders prior on prior.id=redeemed.order_id
    where redeemed.discount_id=v_discount.id
      and (lower(btrim(prior.customer_email))=lower(btrim(v_order.customer_email))
           or (v_order.user_id is not null and prior.user_id=v_order.user_id))
  ) then
    raise exception 'WELCOME_IDENTITY_ALREADY_REDEEMED';
  end if;
  if v_order.discount is null or v_order.discount<=0 or v_order.discount>15
     or v_order.discount>round(v_order.subtotal*0.10,2) then
    raise exception 'WELCOME_DISCOUNT_OUTSIDE_LIMITS';
  end if;
  if v_discount.usage_limit is not null and v_discount.usage_count>=v_discount.usage_limit then
    raise exception 'WELCOME_USAGE_LIMIT_REACHED';
  end if;

  insert into public.coupon_redemptions(discount_id,order_id,customer_email)
  values(v_discount.id,v_order.id,v_order.customer_email)
  on conflict(order_id) do nothing returning id into v_redemption_id;
  if v_redemption_id is null then
    raise exception 'WELCOME_REDEMPTION_CONFLICT';
  end if;
  update public.discounts set usage_count=usage_count+1,updated_at=now() where id=v_discount.id;
  update public.order_coupon_reservations set status='consumed', consumed_at=now()
  where id=v_hold.id and status='active';
  return jsonb_build_object('redeemed',true,'existing',false);
end;
$$;
revoke all on function public.redeem_welcome10_coupon(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.redeem_welcome10_coupon(uuid,timestamptz) to service_role;

commit;
