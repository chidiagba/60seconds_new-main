-- Business QR storefront.
--
-- Each business gets a public page (https://<web host>/b/<business id>) that its QR
-- code points to. Anyone can buy from it without an account:
--   * a permanent menu: products with no event (drinks, merchandise),
--   * tickets and products of the business's upcoming public events
--     (these reuse the existing event checkout),
--   * venue table reservations, now open to guests without an account.
-- Payment, receipts with QR codes, emails and order lookup reuse the existing
-- guest checkout (guest_checkouts, settle_verified_guest_payment, finish_guest_order).

-- 1. Permanent menu items are products without an event. The RLS insert/update
--    policies already allow event_id to be null; only the column still required it.
alter table public.products alter column event_id drop not null;
create index if not exists products_business_menu on public.products (business_id)
  where event_id is null and is_active;

-- 2. Guests can book venue tables without an account.
alter table public.table_reservations alter column guest_id drop not null;

-- The booking itself, shared by signed-in and guest bookings.
create function public.reserve_venue_booking(
  table_key uuid, guest_key uuid, arrival timestamptz, party integer,
  buyer_name text, buyer_email text, note text
) returns public.orders language plpgsql security definer set search_path = public as $$
declare t public.venue_tables; o public.orders; amount numeric; digits integer;
begin
 select * into t from public.venue_tables where id=table_key and is_active for update;
 if not found then raise exception 'Table unavailable'; end if;
 if guest_key is not null and not exists(select 1 from auth.users where id=guest_key) then raise exception 'Sign in to book'; end if;
 if arrival is null or arrival <= now() or party is null or party not between t.min_guests and t.max_guests then raise exception 'Invalid arrival or guest count'; end if;
 if (t.available_from is not null and arrival < t.available_from) or (t.available_until is not null and arrival + make_interval(mins=>t.booking_duration_minutes) > t.available_until) then raise exception 'Outside the table booking dates'; end if;
 if buyer_name is null or length(trim(buyer_name)) not between 1 and 120 or buyer_email is null or length(buyer_email)>254 or trim(buyer_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Enter your name and a valid email'; end if;
 if length(note)>500 then raise exception 'Note is too long'; end if;
 digits:=case when upper(t.currency) in ('BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF') then 0 else 2 end;
 amount:=round(coalesce(nullif(t.deposit_amount,0),t.minimum_spend,0)*1.04,digits);
 if amount <= 0 or amount='NaN'::numeric then raise exception 'The business must set a positive booking deposit or price'; end if;
 insert into public.orders(user_id,business_id,guest_email,items,subtotal,total_amount,currency,status,payment_status,payment_method)
 values(guest_key,t.venue_id,lower(trim(buyer_email)),jsonb_build_array(jsonb_build_object('name',t.name || ' — ' || arrival::text,'type','table','quantity',1,'price',amount)),amount,amount,upper(t.currency),'pending','pending','stripe') returning * into o;
 insert into public.guest_checkouts(order_id) values(o.id);
 insert into public.table_reservations(table_id,venue_id,guest_id,party_size,starts_at,ends_at,status,guest_note,order_id,guest_name,guest_email,table_name,paid_amount,currency)
 values(t.id,t.venue_id,guest_key,party,arrival,arrival+make_interval(mins=>t.booking_duration_minutes),'pending',nullif(trim(note),''),o.id,trim(buyer_name),o.guest_email,t.name,amount,o.currency);
 return o;
exception when exclusion_violation then raise exception 'This table was just booked for that time. Choose another time.';
end $$;
revoke all on function public.reserve_venue_booking(uuid,uuid,timestamptz,integer,text,text,text) from public, anon, authenticated;
grant execute on function public.reserve_venue_booking(uuid,uuid,timestamptz,integer,text,text,text) to service_role;

-- The in-app booking keeps requiring a signed-in guest.
create or replace function public.reserve_venue_order(table_key uuid, guest_key uuid, arrival timestamptz, party integer, buyer_name text, buyer_email text, note text)
returns public.orders language plpgsql security definer set search_path = public as $$
begin
 if guest_key is null then raise exception 'Sign in to book'; end if;
 return public.reserve_venue_booking(table_key,guest_key,arrival,party,buyer_name,buyer_email,note);
end $$;

-- 3. Menu orders: products with no event, from one business, in one currency.
create function public.reserve_menu_order(business_key uuid, buyer_email text, requested_items jsonb)
returns public.orders language plpgsql security definer set search_path = public as $$
declare b public.profiles; p public.products; o public.orders; item jsonb; qty integer; digits integer;
  item_currency text; order_currency text; total numeric := 0; lines jsonb := '[]';
begin
 select * into b from public.profiles where id=business_key and user_type='business';
 if not found then raise exception 'Business unavailable'; end if;
 if buyer_email is null or trim(buyer_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(buyer_email)>254 then raise exception 'Enter a valid email address'; end if;
 if requested_items is null or jsonb_typeof(requested_items)<>'array' or jsonb_array_length(requested_items) not between 1 and 30 then raise exception 'Select 1 to 30 products'; end if;
 -- Aggregate duplicates and lock products in a consistent order.
 for item in select jsonb_build_object('id',value->>'id','quantity',sum((value->>'quantity')::integer)) from jsonb_array_elements(requested_items) group by value->>'id' order by value->>'id' loop
   qty := (item->>'quantity')::integer;
   if qty is null or qty not between 1 and 20 then raise exception 'Quantity must be between 1 and 20'; end if;
   select * into p from public.products where id=(item->>'id')::uuid and business_id=b.id and event_id is null and is_active for update;
   if not found or p.price <= 0 or p.available_quantity is null or p.available_quantity < qty then raise exception 'Product unavailable or insufficient stock'; end if;
   item_currency := upper(coalesce(nullif(trim(p.currency),''), nullif(trim(b.currency),''), 'USD'));
   if order_currency is null then
     order_currency := item_currency;
     digits := case when order_currency in ('BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF') then 0 else 2 end;
   elsif item_currency <> order_currency then raise exception 'Mixed currencies are not supported';
   end if;
   update public.products set available_quantity=available_quantity-qty where id=p.id;
   total := total + round(p.price*1.04,digits)*qty;
   lines := lines || jsonb_build_array(jsonb_build_object('product_id',p.id,'name',p.name,'quantity',qty,'price',round(p.price*1.04,digits),'type',p.type));
 end loop;
 insert into public.orders(user_id,business_id,event_id,video_id,guest_email,items,subtotal,total_amount,currency,status,payment_status,payment_method)
 values(null,b.id,null,null,lower(trim(buyer_email)),lines,total,total,order_currency,'pending','pending','stripe') returning * into o;
 insert into public.guest_checkouts(order_id) values(o.id);
 return o;
end $$;
revoke all on function public.reserve_menu_order(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.reserve_menu_order(uuid,text,jsonb) to service_role;

-- 4. Retry-safe web checkout for menu and venue purchases, mirroring
--    reserve_web_event_checkout: the same request key always maps to one order.
alter table public.web_checkout_attempts
  alter column event_id drop not null,
  add column business_id uuid references public.profiles(id) on delete cascade,
  add column kind text not null default 'event' check (kind in ('event','menu','venue')),
  add column venue_booking jsonb;
alter table public.web_checkout_attempts add constraint web_checkout_attempts_target check (
  (kind = 'event' and event_id is not null) or (kind <> 'event' and business_id is not null)
);

create function public.reserve_business_web_checkout(
  business_key uuid, checkout_kind text, buyer_email text, requested_items jsonb, booking jsonb,
  attempt_key uuid, region text, method text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare attempt public.web_checkout_attempts; purchase public.orders; checkout public.guest_checkouts;
  fresh boolean := false; email text := lower(trim(buyer_email)); items jsonb := coalesce(requested_items,'[]'); venue_key uuid;
begin
 if attempt_key is null or region not in ('NG','OTHER') or method not in ('paystack_card','paystack_transfer','stripe_card') then raise exception 'Invalid payment selection'; end if;
 if checkout_kind not in ('menu','venue') then raise exception 'Invalid checkout'; end if;
 perform pg_advisory_xact_lock(hashtextextended('web-checkout:'||attempt_key::text,0));
 select * into attempt from public.web_checkout_attempts a where a.request_key=attempt_key;
 if found then
  if attempt.kind is distinct from checkout_kind or attempt.business_id is distinct from business_key
   or attempt.buyer_email is distinct from email or attempt.buyer_region is distinct from region
   or attempt.payment_method is distinct from method or attempt.requested_items is distinct from items
   or attempt.venue_booking is distinct from booking then
   raise exception 'An existing checkout has different details. Check its payment status before starting again';
  end if;
  select * into purchase from public.orders where id=attempt.order_id;
 else
  if checkout_kind='menu' then
   purchase := public.reserve_menu_order(business_key,email,items);
  else
   if booking is null or jsonb_typeof(booking)<>'object' or jsonb_array_length(items)<>0 then raise exception 'Invalid table booking'; end if;
   select venue_id into venue_key from public.venue_tables where id=(booking->>'tableId')::uuid;
   if venue_key is distinct from business_key then raise exception 'Table unavailable'; end if;
   purchase := public.reserve_venue_booking((booking->>'tableId')::uuid,null,(booking->>'startsAt')::timestamptz,
     (booking->>'partySize')::integer,booking->>'name',email,booking->>'note');
  end if;
  insert into public.web_checkout_attempts(request_key,order_id,event_id,business_id,kind,buyer_region,payment_method,buyer_email,requested_items,requested_tables,venue_booking)
  values(attempt_key,purchase.id,null,business_key,checkout_kind,region,method,email,items,'[]',booking) returning * into attempt;
  update public.guest_checkouts set provider=case when method='stripe_card' then 'stripe' else 'paystack' end where order_id=purchase.id;
  fresh := true;
 end if;
 select * into checkout from public.guest_checkouts where order_id=purchase.id;
 return jsonb_build_object('order',to_jsonb(purchase),'fresh',fresh,'state',checkout.state,'expiresAt',checkout.expires_at,
  'url',case when checkout.state='reserved' and checkout.expires_at>now() then attempt.checkout_url else null end);
end $$;
revoke all on function public.reserve_business_web_checkout(uuid,text,text,jsonb,jsonb,uuid,text,text) from public, anon, authenticated;
grant execute on function public.reserve_business_web_checkout(uuid,text,text,jsonb,jsonb,uuid,text,text) to service_role;

-- 5. What the QR page shows. Public business details only (no email, phone or
--    payment details), the menu, and upcoming public events with their products.
--    Venue tables are read through their existing public RLS policy.
create function public.public_business_storefront(business_key uuid)
returns jsonb language sql stable security definer set search_path = public as $$
 select jsonb_build_object(
  'business', jsonb_build_object(
    'id', b.id,
    'name', coalesce(nullif(trim(b.business_name),''), nullif(trim(b.full_name),''), b.username),
    'username', b.username,
    'avatarUrl', b.avatar_url,
    'description', coalesce(nullif(trim((to_jsonb(b)->>'business_description')),''), b.bio),
    'address', (to_jsonb(b)->>'business_address'),
    'city', b.location_city,
    'website', (to_jsonb(b)->>'business_website'),
    'hours', (to_jsonb(b)->'business_hours'),
    'currency', upper(coalesce(nullif(trim(b.currency),''),'USD'))),
  'menu', coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'price',p.price,
      'currency',upper(coalesce(nullif(trim(p.currency),''),nullif(trim(b.currency),''),'USD')),'type',p.type,
      'imageUrl',p.image_url,'available',p.available_quantity) order by p.type, p.name)
    from public.products p
    where p.business_id=b.id and p.event_id is null and p.is_active and p.price>0 and p.available_quantity>0), '[]'::jsonb),
  'events', coalesce((
    select jsonb_agg(ev order by (ev->>'startDate'))
    from (
      select jsonb_build_object('id',e.id,'name',e.event_name,'startDate',e.start_date,'endDate',e.end_date,
        'locationName',e.location_name,'imageUrl',e.image_url,'currency',upper(coalesce(nullif(trim(e.currency),''),'USD')),
        'hasTables', exists(select 1 from public.event_tables t where t.event_id=e.id and t.is_active and t.seat_price>0),
        'products', coalesce((
          select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'price',p.price,
            'type',p.type,'imageUrl',p.image_url,'available',p.available_quantity) order by (p.type='ticket') desc, p.price)
          from public.products p
          where p.event_id=e.id and p.is_active and p.price>0 and p.available_quantity>0), '[]'::jsonb)) as ev
      from public.events e
      where coalesce(e.business_id,e.user_id)=b.id and e.is_public and e.status in ('open','published')
        and coalesce(e.end_date,e.start_date) > now()
      order by e.start_date
      limit 20) upcoming), '[]'::jsonb))
 from public.profiles b
 where b.id=business_key and b.user_type='business';
$$;
revoke all on function public.public_business_storefront(uuid) from public;
grant execute on function public.public_business_storefront(uuid) to anon, authenticated, service_role;
