-- Dine-in: guests sit down, order in rounds from the table QR (or staff order for them), and pay the
-- whole bill at the end, with an optional tip, through the existing guest checkout.
--
-- * Each venue table's QR opens a tab. The venue accepts a new tab before anything is prepared,
--   so people who are not really at the table cannot run up a bill.
-- * Friends at the table join the same tab with the 6-digit code shown on the first phone.
-- * Guests hold a secret token (no account needed); only its hash is stored.
-- * Staff see tabs in the app; a kitchen or bar screen opens from a private link, no sign-in.
-- * Paying creates one order with the tab's lines and the tip. Food and drinks were already served,
--   so no QR receipts are issued for a bill; the guest gets an itemised email instead.

-- ------------------------------------------------------------------ tables
create table if not exists public.dine_settings (
  business_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.dine_tabs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.profiles(id) on delete cascade,
  table_id uuid not null references public.venue_tables(id) on delete restrict,
  status text not null default 'requested'
    check (status in ('requested', 'open', 'billing', 'paying', 'paid', 'closed', 'declined')),
  guest_name text check (char_length(guest_name) <= 60),
  party_size integer check (party_size between 1 and 50),
  token_hashes text[] not null default '{}' check (cardinality(token_hashes) <= 12),
  join_code text not null check (join_code ~ '^[0-9]{6}$'),
  join_failures integer not null default 0,
  currency text not null,
  opened_by_staff boolean not null default false,
  paid_order_id uuid references public.orders(id) on delete set null,
  decline_reason text check (char_length(decline_reason) <= 200),
  close_note text check (char_length(close_note) <= 200),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  bill_requested_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
-- One running tab per table; friends join it with the code.
create unique index if not exists dine_tabs_one_active_per_table on public.dine_tabs (table_id)
  where status in ('requested', 'open', 'billing', 'paying');
create index if not exists dine_tabs_business on public.dine_tabs (business_id, status, created_at desc);
create index if not exists dine_tabs_order on public.dine_tabs (paid_order_id);

create table if not exists public.dine_tab_items (
  id uuid primary key default gen_random_uuid(),
  tab_id uuid not null references public.dine_tabs(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_type text,
  name text not null,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity between 1 and 20),
  note text check (char_length(note) <= 200),
  status text not null default 'pending' check (status in ('pending', 'ordered', 'preparing', 'ready', 'served', 'void')),
  round integer not null default 1,
  added_by text not null default 'guest' check (added_by in ('guest', 'staff')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dine_tab_items_tab on public.dine_tab_items (tab_id, created_at);

create table if not exists public.dine_kitchen_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.profiles(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 40),
  scope text not null default 'all' check (scope in ('all', 'food', 'drinks')),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

alter table public.dine_settings enable row level security;
alter table public.dine_tabs enable row level security;
alter table public.dine_tab_items enable row level security;
alter table public.dine_kitchen_links enable row level security;
-- Venues manage their own switch and kitchen links; tabs and items are reached through functions only.
drop policy if exists "venue dine settings" on public.dine_settings;
create policy "venue dine settings" on public.dine_settings for all to authenticated
  using (public.is_venue_manager(business_id)) with check (public.is_venue_manager(business_id));
drop policy if exists "venue kitchen links" on public.dine_kitchen_links;
create policy "venue kitchen links" on public.dine_kitchen_links for select to authenticated using (public.is_venue_manager(business_id));
drop policy if exists "venue revokes kitchen links" on public.dine_kitchen_links;
create policy "venue revokes kitchen links" on public.dine_kitchen_links for update to authenticated
  using (public.is_venue_manager(business_id)) with check (public.is_venue_manager(business_id));
grant select, insert, update on public.dine_settings to authenticated;
grant select (id, business_id, label, scope, created_at, revoked_at), update (revoked_at) on public.dine_kitchen_links to authenticated;

-- ------------------------------------------------------------------ helpers
create or replace function public.dine_hash(token text) returns text
language sql immutable as $$ select encode(sha256(convert_to(coalesce(token, ''), 'UTF8')), 'hex') $$;

create or replace function public.dine_new_token() returns text
language sql volatile as $$ select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;

create or replace function public.dine_new_code() returns text
language sql volatile as $$ select lpad((floor(random() * 1000000))::integer::text, 6, '0') $$;

create or replace function public.dine_digits(currency text) returns integer
language sql immutable as $$
  select case when upper(currency) in ('BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF') then 0 else 2 end
$$;

/** The guest's tab, if their token belongs to it. Locks it for the rest of the transaction. */
create or replace function public.dine_guest_tab(tab_key uuid, token text) returns public.dine_tabs
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs;
begin
  select * into t from public.dine_tabs where id = tab_key for update;
  if not found or not public.dine_hash(token) = any(t.token_hashes) then
    raise exception 'This tab is not available on this phone. Scan the table QR again' using errcode = '42501';
  end if;
  return t;
end $$;

/** The tab with its lines and totals, as both guests and staff see it. */
create or replace function public.dine_tab_json(t public.dine_tabs, for_staff boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'status', t.status, 'guestName', t.guest_name, 'partySize', t.party_size, 'currency', t.currency,
    'joinCode', t.join_code, 'openedByStaff', t.opened_by_staff, 'createdAt', t.created_at, 'acceptedAt', t.accepted_at,
    'billRequestedAt', t.bill_requested_at, 'closedAt', t.closed_at, 'declineReason', t.decline_reason,
    'table', jsonb_build_object('id', vt.id, 'name', vt.name),
    'business', jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.business_name, ''), b.full_name, b.username)),
    'paidOrderId', case when for_staff then t.paid_order_id end,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.name, 'quantity', i.quantity, 'unitPrice', i.unit_price, 'note', i.note,
        'status', i.status, 'round', i.round, 'addedBy', i.added_by, 'productId', i.product_id, 'createdAt', i.created_at)
        order by i.created_at, i.name) from public.dine_tab_items i where i.tab_id = t.id), '[]'),
    'total', coalesce((select sum(i.unit_price * i.quantity) from public.dine_tab_items i where i.tab_id = t.id and i.status <> 'void'), 0))
  from public.venue_tables vt, public.profiles b
  where vt.id = t.table_id and b.id = t.business_id;
$$;

create or replace function public.dine_notify_venue(t public.dine_tabs, title text, body text, dedupe text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if to_regprocedure('public.queue_notification(uuid,text,text,text,jsonb,text,uuid)') is not null then
    perform public.queue_notification(t.business_id, 'sales', title, body,
      jsonb_build_object('kind', 'dine', 'tabId', t.id), dedupe, null);
  end if;
end $$;

-- ------------------------------------------------------------------ guests
/** What the table QR shows before a tab is opened. */
create or replace function public.dine_table(table_key uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'table', jsonb_build_object('id', vt.id, 'name', vt.name),
    'business', jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.business_name, ''), b.full_name, b.username),
      'avatarUrl', b.avatar_url, 'currency', public.business_currency(b.id)),
    'enabled', coalesce(s.enabled, false) and vt.is_active,
    'hasOpenTab', exists (select 1 from public.dine_tabs t where t.table_id = vt.id and t.status in ('requested', 'open', 'billing', 'paying')))
  from public.venue_tables vt
  join public.profiles b on b.id = vt.venue_id
  left join public.dine_settings s on s.business_id = vt.venue_id
  where vt.id = table_key;
$$;

/** Opens a tab at a table. The venue must accept it before orders are prepared. */
create or replace function public.dine_open_tab(table_key uuid, guest text, party integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vt public.venue_tables; t public.dine_tabs; token text := public.dine_new_token(); name text := left(btrim(coalesce(guest, '')), 60);
begin
  select * into vt from public.venue_tables where id = table_key;
  if not found or not vt.is_active or not coalesce((select enabled from public.dine_settings where business_id = vt.venue_id), false) then
    raise exception 'Ordering at the table is not available here' using errcode = 'P0001';
  end if;
  if char_length(name) < 1 then raise exception 'Enter your name so staff can find you' using errcode = '22023'; end if;
  if party is null or party not between 1 and 50 then raise exception 'Enter how many people are at the table' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dine-table:' || vt.id::text, 0));
  if exists (select 1 from public.dine_tabs where table_id = vt.id and status in ('requested', 'open', 'billing', 'paying')) then
    raise exception 'This table already has a tab. Enter the 6-digit code from the phone that opened it to join' using errcode = 'P0001';
  end if;
  insert into public.dine_tabs (business_id, table_id, guest_name, party_size, token_hashes, join_code, currency)
  values (vt.venue_id, vt.id, name, party, array[public.dine_hash(token)], public.dine_new_code(), public.business_currency(vt.venue_id))
  returning * into t;
  perform public.dine_notify_venue(t, vt.name || ': new guests', name || ' · ' || party || ' guest(s) want to order. Accept the tab in Orders.', 'dine-open:' || t.id);
  return jsonb_build_object('tabId', t.id, 'token', token) || jsonb_build_object('tab', public.dine_tab_json(t));
end $$;

/** A friend at the table joins the running tab with the code shown on the first phone. */
create or replace function public.dine_join_tab(table_key uuid, code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs; token text := public.dine_new_token();
begin
  select * into t from public.dine_tabs where table_id = table_key and status in ('requested', 'open', 'billing', 'paying') for update;
  if not found then raise exception 'There is no tab at this table yet. Start one instead' using errcode = 'P0002'; end if;
  if t.join_failures >= 10 then raise exception 'Too many wrong codes. Ask staff to help you join' using errcode = 'P0001'; end if;
  if btrim(coalesce(code, '')) <> t.join_code then
    update public.dine_tabs set join_failures = join_failures + 1 where id = t.id;
    return jsonb_build_object('error', 'That code is not right. Check the code on the phone that opened the tab');
  end if;
  if cardinality(t.token_hashes) >= 12 then raise exception 'This tab already has 12 phones' using errcode = 'P0001'; end if;
  update public.dine_tabs set token_hashes = token_hashes || public.dine_hash(token), updated_at = now() where id = t.id returning * into t;
  return jsonb_build_object('tabId', t.id, 'token', token, 'tab', public.dine_tab_json(t));
end $$;

create or replace function public.dine_tab(tab_key uuid, token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs;
begin
  select * into t from public.dine_tabs where id = tab_key;
  if not found or not public.dine_hash(token) = any(t.token_hashes) then
    raise exception 'This tab is not available on this phone. Scan the table QR again' using errcode = '42501';
  end if;
  return public.dine_tab_json(t);
end $$;

/** Adds a round of items. Stock is taken now; a voided item gives it back. */
create or replace function public.dine_add_items(t public.dine_tabs, requested jsonb, by_staff boolean) returns void
language plpgsql security definer set search_path = public as $$
declare item jsonb; p public.products; qty integer; next_round integer; lines integer; digits integer := public.dine_digits(t.currency);
  summary text := ''; note text;
begin
  if t.status not in ('requested', 'open', 'billing') then
    raise exception 'This tab is %', case t.status when 'paying' then 'being paid. Wait for the payment to finish' else 'closed' end using errcode = 'P0001';
  end if;
  if requested is null or jsonb_typeof(requested) <> 'array' or jsonb_array_length(requested) not between 1 and 30 then
    raise exception 'Choose 1 to 30 items' using errcode = '22023';
  end if;
  select coalesce(max(round), 0) + 1, count(*) into next_round, lines from public.dine_tab_items where tab_id = t.id;
  if lines + jsonb_array_length(requested) > 300 then raise exception 'This tab has too many items. Ask staff for help' using errcode = 'P0001'; end if;
  for item in select value from jsonb_array_elements(requested) order by value->>'id' loop
    qty := (item->>'quantity')::integer;
    if qty is null or qty not between 1 and 20 then raise exception 'Quantity must be between 1 and 20' using errcode = '22023'; end if;
    note := nullif(left(btrim(coalesce(item->>'note', '')), 200), '');
    select * into p from public.products where id = (item->>'id')::uuid and business_id = t.business_id and event_id is null and is_active for update;
    if not found or p.price <= 0 then raise exception 'An item is no longer on the menu' using errcode = 'P0001'; end if;
    if upper(coalesce(nullif(btrim(p.currency), ''), t.currency)) <> upper(t.currency) then
      raise exception '% is priced in another currency', p.name using errcode = 'P0001';
    end if;
    if p.available_quantity is not null then
      if p.available_quantity < qty then raise exception '% is sold out', p.name using errcode = 'P0001'; end if;
      update public.products set available_quantity = available_quantity - qty where id = p.id;
    end if;
    insert into public.dine_tab_items (tab_id, product_id, product_type, name, unit_price, quantity, note, status, round, added_by)
    values (t.id, p.id, p.type, p.name, round(p.price * 1.04, digits), qty, note,
            case when t.status = 'requested' then 'pending' else 'ordered' end, next_round, case when by_staff then 'staff' else 'guest' end);
    summary := summary || case when summary = '' then '' else ', ' end || qty || '× ' || p.name;
  end loop;
  update public.dine_tabs set status = case when status = 'billing' then 'open' else status end, updated_at = now() where id = t.id;
  if t.status <> 'requested' and not by_staff then
    perform public.dine_notify_venue(t, (select name from public.venue_tables where id = t.table_id) || ' ordered', left(summary, 200),
      'dine-round:' || t.id || ':' || next_round);
  end if;
end $$;

create or replace function public.dine_order(tab_key uuid, token text, items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_guest_tab(tab_key, token);
begin
  perform public.dine_add_items(t, items, false);
  select * into t from public.dine_tabs where id = t.id;
  return public.dine_tab_json(t);
end $$;

create or replace function public.dine_request_bill(tab_key uuid, token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_guest_tab(tab_key, token);
begin
  if t.status not in ('open', 'billing') then raise exception 'The bill can be asked for once the tab is accepted' using errcode = 'P0001'; end if;
  update public.dine_tabs set status = 'billing', bill_requested_at = coalesce(bill_requested_at, now()), updated_at = now() where id = t.id returning * into t;
  perform public.dine_notify_venue(t, (select name from public.venue_tables where id = t.table_id) || ' asks for the bill',
    t.guest_name || ' is paying in the app.', 'dine-bill:' || t.id);
  return public.dine_tab_json(t);
end $$;

/** The bill as one order for checkout: the tab's lines plus the tip. Called by the payment server only. */
create or replace function public.reserve_tab_bill(tab_key uuid, token text, buyer_email text, tip numeric) returns public.orders
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_guest_tab(tab_key, token); o public.orders; lines jsonb; total numeric; digits integer := public.dine_digits(t.currency);
  tip_amount numeric := round(coalesce(tip, 0), public.dine_digits(t.currency));
begin
  if t.status = 'paying' then raise exception 'A payment for this bill is already in progress' using errcode = 'P0001'; end if;
  if t.status not in ('open', 'billing') then raise exception 'This tab cannot be paid now' using errcode = 'P0001'; end if;
  if buyer_email is null or btrim(buyer_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(buyer_email) > 254 then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('type', 'tab_item', 'product_id', product_id, 'name', name, 'quantity', qty, 'price', unit_price) order by name),
         sum(unit_price * qty)
    into lines, total
    from (select product_id, name, unit_price, sum(quantity)::integer as qty from public.dine_tab_items
           where tab_id = t.id and status <> 'void' group by product_id, name, unit_price) g;
  if coalesce(total, 0) <= 0 then raise exception 'There is nothing to pay on this tab' using errcode = 'P0001'; end if;
  if tip_amount < 0 or tip_amount > total then raise exception 'The tip can be up to the amount of the bill' using errcode = '22023'; end if;
  if tip_amount > 0 then
    lines := lines || jsonb_build_array(jsonb_build_object('type', 'tip', 'name', 'Tip', 'quantity', 1, 'price', tip_amount));
    total := total + tip_amount;
  end if;
  insert into public.orders (user_id, business_id, event_id, video_id, guest_email, items, subtotal, total_amount, currency, status, payment_status, payment_method, notes)
  values (null, t.business_id, null, null, lower(btrim(buyer_email)), lines, total, total, t.currency, 'pending', 'pending', 'stripe',
          'Dine-in bill · ' || (select name from public.venue_tables where id = t.table_id))
  returning * into o;
  insert into public.guest_checkouts (order_id) values (o.id);
  update public.dine_tabs set status = 'paying', paid_order_id = o.id, updated_at = now() where id = t.id;
  return o;
end $$;

-- ------------------------------------------------------------------ paying the bill
-- The bill's lines are not products to collect: no stock change, no receipts.
create or replace function public.finish_guest_order(order_key uuid, paid boolean, session_key text)
returns public.orders language plpgsql security definer set search_path = public as $function$
declare o public.orders%rowtype; g public.guest_checkouts%rowtype; e public.events%rowtype; item jsonb; i integer; qty integer; ticket boolean;
begin
 select * into o from public.orders where id=order_key for update;
 select * into g from public.guest_checkouts where order_id=order_key for update;
 if not found then raise exception 'Guest order not found'; end if;
 if g.session_id is not null and g.session_id <> session_key then raise exception 'Session mismatch'; end if;
 if g.state <> 'reserved' then return o; end if;
 select * into e from public.events where id=o.event_id;
 if not paid then
   update public.event_table_bookings set state='released' where order_id=o.id and state='held';
   for item in select value from jsonb_array_elements(o.items) loop
     if item->>'type' in ('tab_item', 'tip') then continue; end if;
     update public.products set available_quantity=available_quantity+(item->>'quantity')::integer where id=(item->>'product_id')::uuid;
   end loop;
   update public.orders set status='cancelled',payment_status='failed' where id=o.id returning * into o;
   update public.guest_checkouts set state='released' where order_id=o.id;
   return o;
 end if;
 update public.orders set status='open',payment_status='paid',payment_reference=session_key where id=o.id returning * into o;
 for item in select value from jsonb_array_elements(o.items) loop
   if item->>'type' = 'table' then
     update public.event_table_bookings set state='confirmed' where order_id=o.id and table_id=(item->>'table_id')::uuid and state='held';
     continue;
   end if;
   if item->>'type' in ('tab_item', 'tip') then continue; end if;
   qty := (item->>'quantity')::integer; ticket := item->>'type' = 'ticket';
   update public.products set sold_quantity=coalesce(sold_quantity,0)+qty where id=(item->>'product_id')::uuid;
   for i in 1..(case when ticket then qty else 1 end) loop
     insert into public.ticket_receipts(order_id,order_number,buyer_id,owner_id,event_id,video_id,product_id,ticket_type,receipt_kind,ticket_title,quantity,unit_price,total_price,currency,qr_code_data,ticket_image_url,event_name,event_start_date,event_end_date,location_name)
     values(o.id,o.order_number,null,o.business_id,e.id,e.video_id,(item->>'product_id')::uuid,item->>'type',case when ticket then 'ticket' else 'product' end,item->>'name',case when ticket then 1 else qty end,(item->>'price')::numeric,(item->>'price')::numeric*(case when ticket then 1 else qty end),o.currency,(case when ticket then 'TICKET:' else 'PRODUCT:' end)||gen_random_uuid()::text,e.image_url,e.event_name,e.start_date,e.end_date,e.location_name);
   end loop;
 end loop;
 update public.guest_checkouts set state='paid',session_id=session_key where order_id=o.id;
 return o;
end $function$;

/** Paying closes the tab; a failed or expired payment reopens it so the guest can try again. */
create or replace function public.dine_sync_tab_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs;
begin
  select * into t from public.dine_tabs where paid_order_id = new.id for update;
  if not found then return null; end if;
  if new.payment_status = 'paid' and t.status = 'paying' then
    update public.dine_tabs set status = 'paid', closed_at = now(), updated_at = now() where id = t.id;
    update public.products p set sold_quantity = coalesce(p.sold_quantity, 0) + x.qty
      from (select product_id, sum(quantity) as qty from public.dine_tab_items where tab_id = t.id and status <> 'void' and product_id is not null group by product_id) x
     where p.id = x.product_id;
  elsif new.payment_status in ('failed', 'cancelled', 'expired') and t.status = 'paying' then
    update public.dine_tabs set status = 'billing', paid_order_id = null, updated_at = now() where id = t.id;
  end if;
  return null;
end $$;
drop trigger if exists dine_sync_tab_payment on public.orders;
create trigger dine_sync_tab_payment after update of payment_status on public.orders
  for each row when (old.payment_status is distinct from new.payment_status) execute function public.dine_sync_tab_payment();

-- Web checkout accepts kind 'tab': booking carries { tabId, token, tip }; the token is never stored.
alter table public.web_checkout_attempts drop constraint if exists web_checkout_attempts_kind_check;
alter table public.web_checkout_attempts add constraint web_checkout_attempts_kind_check check (kind in ('event', 'menu', 'venue', 'tab'));

create or replace function public.reserve_business_web_checkout(
  business_key uuid, checkout_kind text, buyer_email text, requested_items jsonb, booking jsonb,
  attempt_key uuid, region text, method text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare attempt public.web_checkout_attempts; purchase public.orders; checkout public.guest_checkouts;
  fresh boolean := false; email text := lower(trim(buyer_email)); items jsonb := coalesce(requested_items,'[]'); venue_key uuid;
  stored_booking jsonb := case when checkout_kind = 'tab' then booking - 'token' else booking end;
begin
 if attempt_key is null or region not in ('NG','OTHER') or method not in ('paystack_card','paystack_transfer','stripe_card') then raise exception 'Invalid payment selection'; end if;
 if checkout_kind not in ('menu','venue','tab') then raise exception 'Invalid checkout'; end if;
 perform pg_advisory_xact_lock(hashtextextended('web-checkout:'||attempt_key::text,0));
 select * into attempt from public.web_checkout_attempts a where a.request_key=attempt_key;
 if found then
  if attempt.kind is distinct from checkout_kind or attempt.business_id is distinct from business_key
   or attempt.buyer_email is distinct from email or attempt.buyer_region is distinct from region
   or attempt.payment_method is distinct from method or attempt.requested_items is distinct from items
   or attempt.venue_booking is distinct from stored_booking then
   raise exception 'An existing checkout has different details. Check its payment status before starting again';
  end if;
  if checkout_kind = 'tab' then perform public.dine_guest_tab((booking->>'tabId')::uuid, booking->>'token'); end if;
  select * into purchase from public.orders where id=attempt.order_id;
 else
  if checkout_kind='menu' then
   purchase := public.reserve_menu_order(business_key,email,items);
  elsif checkout_kind='tab' then
   if booking is null or jsonb_typeof(booking)<>'object' or jsonb_array_length(items)<>0 then raise exception 'Invalid bill'; end if;
   if (select business_id from public.dine_tabs where id=(booking->>'tabId')::uuid) is distinct from business_key then raise exception 'Tab unavailable'; end if;
   purchase := public.reserve_tab_bill((booking->>'tabId')::uuid, booking->>'token', email, (booking->>'tip')::numeric);
  else
   if booking is null or jsonb_typeof(booking)<>'object' or jsonb_array_length(items)<>0 then raise exception 'Invalid table booking'; end if;
   select venue_id into venue_key from public.venue_tables where id=(booking->>'tableId')::uuid;
   if venue_key is distinct from business_key then raise exception 'Table unavailable'; end if;
   purchase := public.reserve_venue_booking((booking->>'tableId')::uuid,null,(booking->>'startsAt')::timestamptz,
     (booking->>'partySize')::integer,booking->>'name',email,booking->>'note');
  end if;
  insert into public.web_checkout_attempts(request_key,order_id,event_id,business_id,kind,buyer_region,payment_method,buyer_email,requested_items,requested_tables,venue_booking)
  values(attempt_key,purchase.id,null,business_key,checkout_kind,region,method,email,items,'[]',stored_booking) returning * into attempt;
  update public.guest_checkouts set provider=case when method='stripe_card' then 'stripe' else 'paystack' end where order_id=purchase.id;
  fresh := true;
 end if;
 select * into checkout from public.guest_checkouts where order_id=purchase.id;
 return jsonb_build_object('order',to_jsonb(purchase),'fresh',fresh,'state',checkout.state,'expiresAt',checkout.expires_at,
  'url',case when checkout.state='reserved' and checkout.expires_at>now() then attempt.checkout_url else null end);
end $$;
revoke all on function public.reserve_business_web_checkout(uuid,text,text,jsonb,jsonb,uuid,text,text) from public, anon, authenticated;
grant execute on function public.reserve_business_web_checkout(uuid,text,text,jsonb,jsonb,uuid,text,text) to service_role;

-- ------------------------------------------------------------------ staff
create or replace function public.dine_staff_tab(tab_key uuid) returns public.dine_tabs
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs;
begin
  select * into t from public.dine_tabs where id = tab_key for update;
  if not found or not public.is_venue_manager(t.business_id) then raise exception 'Only the venue can manage this tab' using errcode = '42501'; end if;
  return t;
end $$;

/** Running tabs and those closed in the last 12 hours, newest first. */
create or replace function public.dine_venue_board(business_key uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_venue_manager(business_key) then raise exception 'Only the venue can see its orders' using errcode = '42501'; end if;
  return jsonb_build_object(
    'enabled', coalesce((select enabled from public.dine_settings where business_id = business_key), false),
    'tabs', coalesce((select jsonb_agg(public.dine_tab_json(t, true) order by
        case t.status when 'requested' then 0 when 'billing' then 1 when 'paying' then 2 when 'open' then 3 else 4 end, t.created_at desc)
      from public.dine_tabs t
      where t.business_id = business_key
        and (t.status in ('requested', 'open', 'billing', 'paying') or coalesce(t.closed_at, t.updated_at) > now() - interval '12 hours')), '[]'));
end $$;

create or replace function public.dine_accept_tab(tab_key uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_staff_tab(tab_key);
begin
  if t.status <> 'requested' then return public.dine_tab_json(t, true); end if;
  update public.dine_tabs set status = 'open', accepted_at = now(), updated_at = now() where id = t.id returning * into t;
  update public.dine_tab_items set status = 'ordered', updated_at = now() where tab_id = t.id and status = 'pending';
  return public.dine_tab_json(t, true);
end $$;

create or replace function public.dine_release_items(tab_key uuid, only_status text[]) returns void
language sql security definer set search_path = public as $$
  update public.products p set available_quantity = p.available_quantity + x.qty
    from (select product_id, sum(quantity) as qty from public.dine_tab_items
           where tab_id = tab_key and status = any(only_status) and product_id is not null group by product_id) x
   where p.id = x.product_id and p.available_quantity is not null;
$$;

create or replace function public.dine_decline_tab(tab_key uuid, reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_staff_tab(tab_key);
begin
  if t.status <> 'requested' then raise exception 'Only a new tab can be declined' using errcode = 'P0001'; end if;
  perform public.dine_release_items(t.id, array['pending']);
  update public.dine_tab_items set status = 'void', updated_at = now() where tab_id = t.id and status = 'pending';
  update public.dine_tabs set status = 'declined', decline_reason = nullif(left(btrim(coalesce(reason, '')), 200), ''), closed_at = now(), updated_at = now()
   where id = t.id returning * into t;
  return public.dine_tab_json(t, true);
end $$;

/** Staff open a tab for guests who do not use their phone; guests can still join it to pay. */
create or replace function public.dine_staff_open_tab(table_key uuid, guest text, party integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vt public.venue_tables; t public.dine_tabs;
begin
  select * into vt from public.venue_tables where id = table_key;
  if not found or not public.is_venue_manager(vt.venue_id) then raise exception 'Only the venue can open tabs' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dine-table:' || vt.id::text, 0));
  if exists (select 1 from public.dine_tabs where table_id = vt.id and status in ('requested', 'open', 'billing', 'paying')) then
    raise exception '% already has a tab', vt.name using errcode = 'P0001';
  end if;
  insert into public.dine_tabs (business_id, table_id, status, guest_name, party_size, join_code, currency, opened_by_staff, accepted_at)
  values (vt.venue_id, vt.id, 'open', nullif(left(btrim(coalesce(guest, '')), 60), ''), case when party between 1 and 50 then party end,
          public.dine_new_code(), public.business_currency(vt.venue_id), true, now())
  returning * into t;
  return public.dine_tab_json(t, true);
end $$;

create or replace function public.dine_staff_order(tab_key uuid, items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_staff_tab(tab_key);
begin
  if t.status = 'requested' then perform public.dine_accept_tab(t.id); select * into t from public.dine_tabs where id = t.id; end if;
  perform public.dine_add_items(t, items, true);
  select * into t from public.dine_tabs where id = t.id;
  return public.dine_tab_json(t, true);
end $$;

create or replace function public.dine_set_item_status_internal(i public.dine_tab_items, t public.dine_tabs, next_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if next_status not in ('ordered', 'preparing', 'ready', 'served', 'void') then raise exception 'Unknown status' using errcode = '22023'; end if;
  if t.status not in ('requested', 'open', 'billing') then raise exception 'This tab is no longer running' using errcode = 'P0001'; end if;
  if i.status = 'void' then raise exception 'This item was removed' using errcode = 'P0001'; end if;
  if next_status = 'void' and i.product_id is not null then
    update public.products set available_quantity = available_quantity + i.quantity where id = i.product_id and available_quantity is not null;
  end if;
  update public.dine_tab_items set status = next_status, updated_at = now() where id = i.id;
end $$;

create or replace function public.dine_set_item_status(item_key uuid, next_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.dine_tab_items; t public.dine_tabs;
begin
  select * into i from public.dine_tab_items where id = item_key for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  t := public.dine_staff_tab(i.tab_id);
  perform public.dine_set_item_status_internal(i, t, next_status);
  return public.dine_tab_json(t, true);
end $$;

/** Ends a tab without paying in the app (settled at the counter, or nothing to pay). */
create or replace function public.dine_close_tab(tab_key uuid, note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dine_tabs := public.dine_staff_tab(tab_key);
begin
  if t.status = 'paying' then raise exception 'A payment is in progress. Wait for it to finish' using errcode = 'P0001'; end if;
  if t.status not in ('requested', 'open', 'billing') then return public.dine_tab_json(t, true); end if;
  perform public.dine_release_items(t.id, array['pending']);
  update public.dine_tab_items set status = 'void', updated_at = now() where tab_id = t.id and status = 'pending';
  update public.dine_tabs set status = 'closed', close_note = nullif(left(btrim(coalesce(note, '')), 200), ''), closed_at = now(), updated_at = now()
   where id = t.id returning * into t;
  return public.dine_tab_json(t, true);
end $$;

/** A private link for a kitchen or bar screen. The link is shown once; only its hash is kept. */
create or replace function public.dine_create_kitchen_link(business_key uuid, link_label text, link_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare token text := public.dine_new_token(); link public.dine_kitchen_links;
begin
  if not public.is_venue_manager(business_key) then raise exception 'Only the venue can create screen links' using errcode = '42501'; end if;
  if (select count(*) from public.dine_kitchen_links where business_id = business_key and revoked_at is null) >= 10 then
    raise exception 'Remove an old screen link first (10 at most)' using errcode = 'P0001';
  end if;
  insert into public.dine_kitchen_links (business_id, label, scope, token_hash)
  values (business_key, left(btrim(coalesce(link_label, 'Kitchen')), 40), coalesce(link_scope, 'all'), public.dine_hash(token)) returning * into link;
  return jsonb_build_object('id', link.id, 'label', link.label, 'scope', link.scope, 'token', token);
end $$;

-- ------------------------------------------------------------------ kitchen / bar screen
create or replace function public.dine_kitchen_link(token text) returns public.dine_kitchen_links
language plpgsql security definer set search_path = public as $$
declare k public.dine_kitchen_links;
begin
  select * into k from public.dine_kitchen_links where token_hash = public.dine_hash(token) and revoked_at is null;
  if not found then raise exception 'This screen link was removed. Ask the manager for a new one' using errcode = '42501'; end if;
  return k;
end $$;

create or replace function public.dine_kitchen_board(token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.dine_kitchen_links := public.dine_kitchen_link(token);
begin
  return jsonb_build_object(
    'label', k.label, 'scope', k.scope,
    'business', (select coalesce(nullif(business_name, ''), full_name, username) from public.profiles where id = k.business_id),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.name, 'quantity', i.quantity, 'note', i.note, 'status', i.status, 'round', i.round,
        'table', vt.name, 'guest', t.guest_name, 'createdAt', i.created_at) order by i.created_at)
      from public.dine_tab_items i
      join public.dine_tabs t on t.id = i.tab_id
      join public.venue_tables vt on vt.id = t.table_id
      where t.business_id = k.business_id and t.status in ('open', 'billing', 'paying')
        and i.status in ('ordered', 'preparing', 'ready')
        and (k.scope = 'all' or (k.scope = 'food' and i.product_type = 'food') or (k.scope = 'drinks' and i.product_type = 'drink'))), '[]'));
end $$;

create or replace function public.dine_kitchen_set_status(token text, item_key uuid, next_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.dine_kitchen_links := public.dine_kitchen_link(token); i public.dine_tab_items; t public.dine_tabs;
begin
  if next_status not in ('preparing', 'ready', 'served') then raise exception 'The screen can only mark preparing, ready or served' using errcode = '22023'; end if;
  select * into i from public.dine_tab_items where id = item_key for update;
  select * into t from public.dine_tabs where id = i.tab_id for update;
  if i.id is null or t.business_id <> k.business_id then raise exception 'Item not found' using errcode = 'P0002'; end if;
  perform public.dine_set_item_status_internal(i, t, next_status);
  return public.dine_kitchen_board(token);
end $$;

-- ------------------------------------------------------------------ permissions
revoke all on function public.dine_guest_tab(uuid, text), public.dine_tab_json(public.dine_tabs, boolean), public.dine_notify_venue(public.dine_tabs, text, text, text),
  public.dine_add_items(public.dine_tabs, jsonb, boolean), public.reserve_tab_bill(uuid, text, text, numeric), public.dine_staff_tab(uuid),
  public.dine_release_items(uuid, text[]), public.dine_set_item_status_internal(public.dine_tab_items, public.dine_tabs, text),
  public.dine_kitchen_link(text), public.dine_sync_tab_payment(), public.dine_new_token(), public.dine_new_code()
  from public, anon, authenticated;
grant execute on function public.reserve_tab_bill(uuid, text, text, numeric) to service_role;
revoke all on function public.dine_table(uuid), public.dine_open_tab(uuid, text, integer), public.dine_join_tab(uuid, text),
  public.dine_tab(uuid, text), public.dine_order(uuid, text, jsonb), public.dine_request_bill(uuid, text),
  public.dine_kitchen_board(text), public.dine_kitchen_set_status(text, uuid, text) from public;
grant execute on function public.dine_table(uuid), public.dine_open_tab(uuid, text, integer), public.dine_join_tab(uuid, text),
  public.dine_tab(uuid, text), public.dine_order(uuid, text, jsonb), public.dine_request_bill(uuid, text),
  public.dine_kitchen_board(text), public.dine_kitchen_set_status(text, uuid, text) to anon, authenticated;
revoke all on function public.dine_venue_board(uuid), public.dine_accept_tab(uuid), public.dine_decline_tab(uuid, text),
  public.dine_staff_open_tab(uuid, text, integer), public.dine_staff_order(uuid, jsonb), public.dine_set_item_status(uuid, text),
  public.dine_close_tab(uuid, text), public.dine_create_kitchen_link(uuid, text, text) from public, anon;
grant execute on function public.dine_venue_board(uuid), public.dine_accept_tab(uuid), public.dine_decline_tab(uuid, text),
  public.dine_staff_open_tab(uuid, text, integer), public.dine_staff_order(uuid, jsonb), public.dine_set_item_status(uuid, text),
  public.dine_close_tab(uuid, text), public.dine_create_kitchen_link(uuid, text, text) to authenticated;
