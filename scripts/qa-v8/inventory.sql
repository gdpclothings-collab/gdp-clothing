-- Test-only snapshot of five production function definitions. No rows or keys.
CREATE OR REPLACE FUNCTION public.apply_paid_order_inventory(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_item record;
  v_res public.order_inventory_reservations%rowtype;
  v_location_id uuid;
  v_available integer;
  v_after integer;
  v_total integer;
  v_allocated integer := 0;
  v_shortages jsonb := '[]'::jsonb;
begin
  for v_item in
    select
      oi.id as order_item_id,
      oi.variant_id,
      oi.quantity,
      oi.name,
      p.track_inventory
    from public.order_items oi
    join public.products p on p.id = oi.product_id
    where oi.order_id = p_order_id
      and oi.variant_id is not null
      and p.track_inventory = true
    order by oi.variant_id, oi.id
  loop
    if exists (
      select 1
      from public.order_inventory_allocations a
      where a.order_item_id = v_item.order_item_id
    ) then
      continue;
    end if;

    select *
      into v_res
    from public.order_inventory_reservations
    where order_item_id = v_item.order_item_id
      and status = 'active'
    for update;

    if found then
      perform 1
      from public.inventory_levels
      where location_id = v_res.location_id
        and variant_id = v_res.variant_id
      for update;

      select available
        into v_available
      from public.inventory_levels
      where location_id = v_res.location_id
        and variant_id = v_res.variant_id;

      update public.inventory_levels
      set committed = greatest(0, committed - v_res.quantity),
          updated_at = now()
      where location_id = v_res.location_id
        and variant_id = v_res.variant_id;

      update public.order_inventory_reservations
      set status = 'consumed',
          consumed_at = now(),
          updated_at = now()
      where id = v_res.id;

      insert into public.inventory_adjustments(
        location_id,
        variant_id,
        adjustment,
        before_quantity,
        after_quantity,
        reason,
        note,
        actor_user_id
      )
      values (
        v_res.location_id,
        v_res.variant_id,
        -v_res.quantity,
        coalesce(v_available, 0) + v_res.quantity,
        coalesce(v_available, 0),
        'sale',
        'Paid order inventory allocation (reserved at checkout)',
        null
      );

      insert into public.order_inventory_allocations(
        order_id,
        order_item_id,
        variant_id,
        location_id,
        quantity
      )
      values (
        p_order_id,
        v_item.order_item_id,
        v_res.variant_id,
        v_res.location_id,
        v_res.quantity
      )
      on conflict (order_item_id) do nothing;

      v_allocated := v_allocated + 1;
      continue;
    end if;

    -- Backward-compatible fallback for orders created before reservation hardening.
    v_location_id := null;
    v_available := null;

    select l.id, il.available
      into v_location_id, v_available
    from public.inventory_locations l
    join public.inventory_levels il
      on il.location_id = l.id
     and il.variant_id = v_item.variant_id
    where l.active = true
      and l.fulfills_online = true
      and il.available >= v_item.quantity
    order by l.is_default desc, l.sort_order asc, il.available desc, l.id
    limit 1
    for update of il;

    if v_location_id is null then
      v_shortages := v_shortages || jsonb_build_array(
        jsonb_build_object(
          'order_item_id', v_item.order_item_id,
          'variant_id', v_item.variant_id,
          'name', v_item.name,
          'required', v_item.quantity
        )
      );
      continue;
    end if;

    v_after := v_available - v_item.quantity;

    update public.inventory_levels
    set available = v_after,
        updated_at = now()
    where location_id = v_location_id
      and variant_id = v_item.variant_id;

    insert into public.inventory_adjustments(
      location_id,
      variant_id,
      adjustment,
      before_quantity,
      after_quantity,
      reason,
      note,
      actor_user_id
    )
    values (
      v_location_id,
      v_item.variant_id,
      -v_item.quantity,
      v_available,
      v_after,
      'sale',
      'Paid order inventory allocation (legacy fallback)',
      null
    );

    insert into public.order_inventory_allocations(
      order_id,
      order_item_id,
      variant_id,
      location_id,
      quantity
    )
    values (
      p_order_id,
      v_item.order_item_id,
      v_item.variant_id,
      v_location_id,
      v_item.quantity
    )
    on conflict (order_item_id) do nothing;

    select coalesce(sum(available), 0)
      into v_total
    from public.inventory_levels
    where variant_id = v_item.variant_id;

    update public.product_variants
    set stock = v_total,
        updated_at = now()
    where id = v_item.variant_id;

    v_allocated := v_allocated + 1;
  end loop;

  return jsonb_build_object(
    'allocated_items', v_allocated,
    'shortages', v_shortages
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.release_expired_checkout_reservations()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_order_id uuid;
  v_count integer := 0;
begin
  for v_order_id in
    select distinct x.order_id
    from (
      select order_id
      from public.order_inventory_reservations
      where status = 'active' and expires_at <= now()
      union
      select order_id
      from public.order_coupon_reservations
      where status = 'active' and expires_at <= now()
    ) x
  loop
    perform public.release_order_inventory_reservations(v_order_id, 'expired');
    perform public.release_order_coupon_reservation(v_order_id, 'expired');

    update public.orders
    set payment_status = 'failed',
        status = 'payment_failed',
        fulfillment_status = 'unfulfilled',
        updated_at = now()
    where id = v_order_id
      and payment_status = 'pending';

    v_count := v_count + 1;
  end loop;

  delete from public.checkout_rate_limits
  where updated_at < now() - interval '24 hours';

  return v_count;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.release_order_coupon_reservation(p_order_id uuid, p_status text DEFAULT 'released'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_status text;
begin
  v_status := case when p_status = 'expired' then 'expired' else 'released' end;

  update public.order_coupon_reservations
  set status = v_status,
      released_at = now()
  where order_id = p_order_id
    and status = 'active';

  return found;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.release_order_inventory_reservations(p_order_id uuid, p_status text DEFAULT 'released'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_res record;
  v_released integer := 0;
  v_total integer;
  v_final_status text;
begin
  v_final_status := case when p_status = 'expired' then 'expired' else 'released' end;

  for v_res in
    select *
    from public.order_inventory_reservations
    where order_id = p_order_id
      and status = 'active'
    order by variant_id, order_item_id
    for update
  loop
    perform 1
    from public.inventory_levels
    where location_id = v_res.location_id
      and variant_id = v_res.variant_id
    for update;

    update public.inventory_levels
    set available = available + v_res.quantity,
        committed = greatest(0, committed - v_res.quantity),
        updated_at = now()
    where location_id = v_res.location_id
      and variant_id = v_res.variant_id;

    update public.order_inventory_reservations
    set status = v_final_status,
        released_at = now(),
        updated_at = now()
    where id = v_res.id;

    select coalesce(sum(available), 0)
      into v_total
    from public.inventory_levels
    where variant_id = v_res.variant_id;

    update public.product_variants
    set stock = v_total,
        updated_at = now()
    where id = v_res.variant_id;

    v_released := v_released + 1;
  end loop;

  return v_released;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.reserve_order_inventory(p_order_id uuid, p_expires_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_item record;
  v_location_id uuid;
  v_available integer;
  v_total integer;
  v_reserved integer := 0;
begin
  perform public.release_expired_checkout_reservations();

  if p_expires_at is null or p_expires_at <= now() then
    raise exception 'INVALID_RESERVATION_EXPIRY';
  end if;

  for v_item in
    select
      oi.id as order_item_id,
      oi.variant_id,
      oi.quantity,
      oi.name
    from public.order_items oi
    join public.product_variants pv on pv.id = oi.variant_id
    join public.products p on p.id = oi.product_id
    where oi.order_id = p_order_id
      and oi.variant_id is not null
      and p.track_inventory = true
    order by oi.variant_id, oi.id
  loop
    if exists (
      select 1
      from public.order_inventory_reservations r
      where r.order_item_id = v_item.order_item_id
        and r.status in ('active','consumed')
    ) then
      continue;
    end if;

    v_location_id := null;
    v_available := null;

    select l.id, il.available
      into v_location_id, v_available
    from public.inventory_locations l
    join public.inventory_levels il
      on il.location_id = l.id
     and il.variant_id = v_item.variant_id
    where l.active = true
      and l.fulfills_online = true
      and il.available >= v_item.quantity
    order by l.is_default desc, l.sort_order asc, il.available desc, l.id
    limit 1
    for update of il;

    if v_location_id is null then
      raise exception 'INSUFFICIENT_INVENTORY|%|%|%',
        coalesce(v_item.name, 'Item'),
        v_item.variant_id,
        v_item.quantity;
    end if;

    update public.inventory_levels
    set available = available - v_item.quantity,
        committed = committed + v_item.quantity,
        updated_at = now()
    where location_id = v_location_id
      and variant_id = v_item.variant_id;

    insert into public.order_inventory_reservations(
      order_id,
      order_item_id,
      variant_id,
      location_id,
      quantity,
      status,
      expires_at
    )
    values (
      p_order_id,
      v_item.order_item_id,
      v_item.variant_id,
      v_location_id,
      v_item.quantity,
      'active',
      p_expires_at
    );

    select coalesce(sum(available), 0)
      into v_total
    from public.inventory_levels
    where variant_id = v_item.variant_id;

    update public.product_variants
    set stock = v_total,
        updated_at = now()
    where id = v_item.variant_id;

    v_reserved := v_reserved + 1;
  end loop;

  return jsonb_build_object('reserved_items', v_reserved, 'expires_at', p_expires_at);
end;
$function$
;
