-- Business analytics suite.
--
-- Replaces the mock analytics screen with real figures for the signed-in business:
--   * business_analytics(): sales, products, customers, timing, attendance, money and
--     views for a period, compared with the previous period of the same length;
--   * business_sales_export(): one row per order line, for the CSV export;
--   * content_views + record_content_view(): anonymous, de-duplicated views of
--     event pages, videos and storefronts, so views can be compared with purchases.
-- Money follows the wallet's rule (ensure_paid_order_owner_ledger): net is
-- payment_metadata.net_amount, otherwise total / 1.04; the fee is the difference.

begin;

-- ---------------------------------------------------------------------------
-- Anonymous view tracking
-- ---------------------------------------------------------------------------
create table public.content_views (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.profiles(id) on delete cascade,
  subject_type text not null check (subject_type in ('event', 'video', 'storefront')),
  subject_id uuid not null,
  -- md5 of a random per-device key: counts unique viewers without identifying anyone.
  viewer_hash text not null check (viewer_hash ~ '^[0-9a-f]{32}$'),
  source text not null default 'app' check (source in ('app', 'web')),
  viewed_on date not null default ((now() at time zone 'UTC')::date),
  created_at timestamptz not null default now(),
  unique (subject_type, subject_id, viewer_hash, viewed_on)
);
create index content_views_business_day on public.content_views (business_id, viewed_on);
create index content_views_viewer_day on public.content_views (viewer_hash, viewed_on);
alter table public.content_views enable row level security;
revoke all on public.content_views from anon, authenticated;

-- One view per viewer, subject and day. The owner's own views are ignored.
create function public.record_content_view(subject_kind text, subject_key uuid, viewer_key text, view_source text default 'app')
returns void language plpgsql security definer set search_path = public as $$
declare owner_id uuid; hash text;
begin
  if subject_kind not in ('event', 'video', 'storefront') or subject_key is null
     or viewer_key is null or viewer_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return;
  end if;
  if subject_kind = 'event' then
    select coalesce(e.business_id, e.user_id) into owner_id from public.events e where e.id = subject_key and e.is_public;
  elsif subject_kind = 'video' then
    select v.user_id into owner_id from public.videos v where v.id = subject_key and v.is_public and v.status = 'published';
  else
    owner_id := subject_key;
  end if;
  if owner_id is null or owner_id = auth.uid()
     or not exists (select 1 from public.profiles p where p.id = owner_id and p.user_type = 'business') then
    return;
  end if;
  hash := md5(lower(viewer_key));
  -- A single device cannot inflate counts beyond a plausible day of browsing.
  if (select count(*) from public.content_views c where c.viewer_hash = hash and c.viewed_on = (now() at time zone 'UTC')::date) >= 300 then
    return;
  end if;
  insert into public.content_views (business_id, subject_type, subject_id, viewer_hash, source)
  values (owner_id, subject_kind, subject_key, hash, case when view_source = 'web' then 'web' else 'app' end)
  on conflict do nothing;
end $$;
revoke all on function public.record_content_view(text, uuid, text, text) from public;
grant execute on function public.record_content_view(text, uuid, text, text) to anon, authenticated;

-- Views are kept for 13 months, enough for a year-on-year comparison.
create function public.purge_old_content_views() returns integer
language sql security definer set search_path = public as $$
  with gone as (delete from public.content_views where viewed_on < (now() - interval '400 days')::date returning 1)
  select count(*)::integer from gone;
$$;
revoke all on function public.purge_old_content_views() from public, anon, authenticated;
grant execute on function public.purge_old_content_views() to service_role;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- "ada@example.com" -> "a***@example.com": enough to recognise a regular, not to contact them.
create function public.mask_email(address text) returns text language sql immutable as $$
  select case when address is null or position('@' in address) < 2 then null
    else left(lower(trim(address)), 1) || '***' || substring(lower(trim(address)) from position('@' in trim(address))) end;
$$;

-- What the business earns from one order, exactly as its wallet is credited.
create function public.order_net_amount(metadata jsonb, total numeric) returns numeric language sql immutable as $$
  select coalesce(nullif(metadata ->> 'net_amount', '')::numeric, round(coalesce(total, 0) / 1.04, 2));
$$;

create function public.analytics_period_ok(period_start timestamptz, period_end timestamptz) returns boolean language sql immutable as $$
  select period_start is not null and period_end is not null and period_end > period_start
     and period_end - period_start <= interval '400 days';
$$;

create function public.analytics_business() returns uuid language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception using errcode = '42501', message = 'Sign in to see analytics'; end if;
  if not exists (select 1 from public.profiles where id = me and user_type = 'business') then
    raise exception using errcode = '42501', message = 'Analytics are available for business accounts';
  end if;
  return me;
end $$;
revoke all on function public.analytics_business() from public, anon;

-- ---------------------------------------------------------------------------
-- The analytics report
-- ---------------------------------------------------------------------------
-- Volatile only because it stages the period's orders in a temporary table; it changes no data.
create function public.business_analytics(period_start timestamptz, period_end timestamptz, tz text default 'UTC')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.analytics_business();
  prev_start timestamptz;
  zone text := 'UTC';
  money jsonb; timeline jsonb; products jsonb; categories jsonb; customers jsonb; top_customers jsonb;
  places jsonb; heatmap jsonb; attendance jsonb; events_report jsonb; views jsonb;
begin
  if not public.analytics_period_ok(period_start, period_end) then raise exception 'Choose a period of up to 13 months'; end if;
  if tz is not null and exists (select 1 from pg_timezone_names where name = tz) then zone := tz; end if;
  prev_start := period_start - (period_end - period_start);

  if to_regclass('pg_temp.analytics_orders') is null then
    create temporary table analytics_orders (like public.orders) on commit drop;
  else
    truncate analytics_orders;
  end if;
  insert into analytics_orders
    select o.* from public.orders o
     where o.business_id = me and o.payment_status in ('paid', 'refunded') and o.created_at >= prev_start and o.created_at < period_end;

  -- Money and headline numbers, per currency, with the previous period for comparison.
  select coalesce(jsonb_agg(m order by (m ->> 'gross')::numeric desc), '[]') into money from (
    select jsonb_build_object(
      'currency', o.currency,
      'gross', round(sum(o.total_amount) filter (where cur), 2),
      'net', round(sum(public.order_net_amount(o.payment_metadata, o.total_amount)) filter (where cur and o.payment_status = 'paid'), 2),
      'fees', round(sum(o.total_amount - public.order_net_amount(o.payment_metadata, o.total_amount)) filter (where cur and o.payment_status = 'paid'), 2),
      'discounts', round(coalesce(sum(o.discount_amount) filter (where cur), 0), 2),
      'refunds', round(coalesce(sum(o.total_amount) filter (where cur and o.payment_status = 'refunded'), 0), 2),
      'refundCount', count(*) filter (where cur and o.payment_status = 'refunded'),
      'orders', count(*) filter (where cur),
      'itemsSold', coalesce(sum(qty) filter (where cur), 0),
      'averageOrder', round(avg(o.total_amount) filter (where cur), 2),
      'previousGross', round(coalesce(sum(o.total_amount) filter (where not cur), 0), 2),
      'previousOrders', count(*) filter (where not cur)) as m
    from (
      select a.*, a.created_at >= period_start as cur,
             (select coalesce(sum(greatest(coalesce((l ->> 'quantity')::numeric, 0), 0)), 0)
                from jsonb_array_elements(case when jsonb_typeof(a.items) = 'array' then a.items else '[]' end) l) as qty
      from analytics_orders a) o
    group by o.currency
    having count(*) filter (where cur) > 0 or count(*) filter (where not cur) > 0) money_rows;

  -- Daily sales in the business's time zone.
  select coalesce(jsonb_agg(d order by d ->> 'day', d ->> 'currency'), '[]') into timeline from (
    select jsonb_build_object('day', (a.created_at at time zone zone)::date, 'currency', a.currency,
      'gross', round(sum(a.total_amount), 2), 'orders', count(*)) as d
    from analytics_orders a where a.created_at >= period_start and a.payment_status = 'paid'
    group by (a.created_at at time zone zone)::date, a.currency) days;

  -- Products and services: every order line, grouped by item.
  select coalesce(jsonb_agg(x order by (x ->> 'revenue')::numeric desc), '[]') into products from (
    select jsonb_build_object(
      'productId', min(l.product_id), 'name', min(l.name), 'type', l.kind, 'currency', l.currency,
      'quantity', sum(l.quantity), 'revenue', round(sum(l.quantity * l.price), 2), 'orders', count(distinct l.order_id)) as x
    from (
      select a.id as order_id, a.currency,
             coalesce(e ->> 'product_id', e ->> 'table_id') as product_id,
             -- Table lines carry the booked time in their name; group them by table.
             case when coalesce(e ->> 'type', '') = 'table' and position(' · ' in coalesce(e ->> 'name', '')) > 0
                  then split_part(e ->> 'name', ' · ', 1) else coalesce(nullif(e ->> 'name', ''), 'Item') end as name,
             coalesce(nullif(e ->> 'type', ''), 'other') as kind,
             greatest(coalesce((e ->> 'quantity')::numeric, 0), 0) as quantity,
             coalesce((e ->> 'price')::numeric, 0) as price
      from analytics_orders a, jsonb_array_elements(case when jsonb_typeof(a.items) = 'array' then a.items else '[]' end) e
      where a.created_at >= period_start and a.payment_status = 'paid') l
    -- Grouped by name so a product that was deleted and recreated stays one line.
    group by lower(l.name), l.kind, l.currency
    order by sum(l.quantity * l.price) desc
    limit 50) top_items;

  select coalesce(jsonb_agg(x order by (x ->> 'revenue')::numeric desc), '[]') into categories from (
    select jsonb_build_object('type', kind, 'currency', currency, 'quantity', sum(quantity), 'revenue', round(sum(quantity * price), 2)) as x
    from (
      select a.currency, coalesce(nullif(e ->> 'type', ''), 'other') as kind,
             greatest(coalesce((e ->> 'quantity')::numeric, 0), 0) as quantity, coalesce((e ->> 'price')::numeric, 0) as price
      from analytics_orders a, jsonb_array_elements(case when jsonb_typeof(a.items) = 'array' then a.items else '[]' end) e
      where a.created_at >= period_start and a.payment_status = 'paid') l
    group by kind, currency) category_rows;

  -- Customers: app members by account, guests by email. "New" means their first
  -- paid order with this business falls inside the period.
  with buyers as (
    select a.*, coalesce(a.user_id::text, 'guest:' || lower(trim(a.guest_email))) as buyer_key
    from analytics_orders a where a.payment_status = 'paid' and (a.user_id is not null or a.guest_email is not null)),
  firsts as (
    select coalesce(o.user_id::text, 'guest:' || lower(trim(o.guest_email))) as buyer_key, min(o.created_at) as first_at
    from public.orders o
    where o.business_id = me and o.payment_status = 'paid' and (o.user_id is not null or o.guest_email is not null)
    group by 1),
  cur as (select b.buyer_key, bool_or(b.user_id is not null) as member, count(*) as orders from buyers b where b.created_at >= period_start group by b.buyer_key)
  select jsonb_build_object(
    'total', count(*),
    'new', count(*) filter (where f.first_at >= period_start),
    'returning', count(*) filter (where f.first_at < period_start),
    'members', count(*) filter (where c.member),
    'guests', count(*) filter (where not c.member),
    'repeatInPeriod', count(*) filter (where c.orders >= 2),
    'previousTotal', (select count(distinct b.buyer_key) from buyers b where b.created_at < period_start))
  into customers from cur c join firsts f using (buyer_key);

  -- Top spenders per currency. Members by display name; guests by masked email.
  select coalesce(jsonb_agg(x order by x ->> 'currency', (x ->> 'spent')::numeric desc), '[]') into top_customers from (
    select jsonb_build_object('currency', currency, 'name', name, 'member', member, 'orders', orders, 'spent', spent) as x
    from (
      select a.currency,
             coalesce(nullif(trim(p.full_name), ''), nullif(trim(p.username), ''), public.mask_email(a.guest_email), 'Customer') as name,
             a.user_id is not null as member, count(*) as orders, round(sum(a.total_amount), 2) as spent,
             row_number() over (partition by a.currency order by sum(a.total_amount) desc) as rank
      from analytics_orders a left join public.profiles p on p.id = a.user_id
      where a.created_at >= period_start and a.payment_status = 'paid' and (a.user_id is not null or a.guest_email is not null)
      group by a.currency, coalesce(a.user_id::text, 'guest:' || lower(trim(a.guest_email))), 2, 3) ranked
    where rank <= 10) top_rows;

  -- Where app members come from (guests don't share a location).
  select jsonb_build_object(
    'cities', coalesce((select jsonb_agg(jsonb_build_object('name', city, 'customers', n) order by n desc) from (
      select initcap(trim(p.location_city)) as city, count(distinct p.id) as n
      from analytics_orders a join public.profiles p on p.id = a.user_id
      where a.created_at >= period_start and a.payment_status = 'paid' and nullif(trim(p.location_city), '') is not null
      group by 1 order by 2 desc limit 8) c), '[]'),
    'countries', coalesce((select jsonb_agg(jsonb_build_object('name', country, 'customers', n) order by n desc) from (
      select coalesce(nullif(trim(p.country), ''), upper(p.country_code)) as country, count(distinct p.id) as n
      from analytics_orders a join public.profiles p on p.id = a.user_id
      where a.created_at >= period_start and a.payment_status = 'paid' and coalesce(nullif(trim(p.country), ''), p.country_code) is not null
      group by 1 order by 2 desc limit 8) c), '[]'))
  into places;

  -- Busiest times: paid orders by weekday (1 = Monday) and hour, in local time.
  select coalesce(jsonb_agg(jsonb_build_object('weekday', dow, 'hour', hr, 'orders', n) order by dow, hr), '[]') into heatmap from (
    select extract(isodow from a.created_at at time zone zone)::int as dow, extract(hour from a.created_at at time zone zone)::int as hr, count(*) as n
    from analytics_orders a where a.created_at >= period_start and a.payment_status = 'paid' group by 1, 2) h;

  -- Attendance for things that took place in the period (and have already happened).
  select jsonb_build_object(
    'tickets', (select jsonb_build_object('issued', coalesce(sum(r.quantity), 0), 'scanned', coalesce(sum(r.quantity) filter (where r.redeemed_at is not null), 0))
                from public.ticket_receipts r
                where r.owner_id = me and r.receipt_kind = 'ticket' and r.is_active
                  and r.event_start_date >= period_start and r.event_start_date < least(period_end, now())),
    'products', (select jsonb_build_object('issued', coalesce(sum(r.quantity), 0), 'collected', coalesce(sum(r.quantity) filter (where r.redeemed_at is not null), 0))
                from public.ticket_receipts r
                where r.owner_id = me and r.receipt_kind = 'product' and r.is_active and r.issued_at >= period_start and r.issued_at < period_end),
    'eventTables', (select jsonb_build_object('bookings', count(*), 'seats', coalesce(sum(b.seats), 0),
                    'checkedInSeats', coalesce(sum(b.seats) filter (where b.checked_in_at is not null), 0))
                from public.event_table_bookings b join public.events e on e.id = b.event_id
                where coalesce(e.business_id, e.user_id) = me and b.state = 'confirmed'
                  and coalesce(b.starts_at, e.start_date) >= period_start and coalesce(b.starts_at, e.start_date) < least(period_end, now())),
    'venueTables', (select jsonb_build_object(
                    'bookings', count(*),
                    'confirmed', count(*) filter (where r.status in ('confirmed', 'completed') or r.checked_in_at is not null),
                    'checkedIn', count(*) filter (where r.checked_in_at is not null or r.status = 'completed'),
                    'noShows', count(*) filter (where r.status = 'no_show' or (r.status = 'confirmed' and r.checked_in_at is null and r.ends_at < now())),
                    'cancelled', count(*) filter (where r.status in ('cancelled', 'declined')),
                    'averageParty', round(avg(r.party_size) filter (where r.status not in ('cancelled', 'declined')), 1))
                from public.table_reservations r
                where r.venue_id = me and r.starts_at >= period_start and r.starts_at < period_end))
  into attendance;

  -- Each event that starts in the period, with sales, sell-through, scans and views.
  -- Each source is grouped once rather than queried per event.
  with ev as (
    select e.id, e.event_name, e.start_date, e.end_date, e.currency from public.events e
    where coalesce(e.business_id, e.user_id) = me and e.start_date >= period_start and e.start_date < period_end
    order by e.start_date limit 60),
  sales as (
    select o.event_id, round(sum(o.total_amount), 2) as revenue, count(*) as orders from public.orders o
    where o.business_id = me and o.payment_status = 'paid' and o.event_id in (select id from ev) group by o.event_id),
  stock as (
    select p.event_id, sum(p.sold_quantity) as sold, sum(p.sold_quantity + greatest(p.available_quantity, 0)) filter (where p.is_active) as offered
    from public.products p where p.type = 'ticket' and p.event_id in (select id from ev) group by p.event_id),
  scans as (
    select r.event_id, sum(r.quantity) as scanned from public.ticket_receipts r
    where r.owner_id = me and r.receipt_kind = 'ticket' and r.redeemed_at is not null and r.event_id in (select id from ev) group by r.event_id),
  seen as (
    select v.subject_id, count(*) as views from public.content_views v
    where v.business_id = me and v.subject_type = 'event' and v.subject_id in (select id from ev) group by v.subject_id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', ev.id, 'name', ev.event_name, 'startDate', ev.start_date, 'currency', ev.currency,
      'revenue', coalesce(sales.revenue, 0), 'orders', coalesce(sales.orders, 0),
      'ticketsSold', coalesce(stock.sold, 0), 'ticketsAvailable', coalesce(stock.offered, 0),
      'ticketsScanned', coalesce(scans.scanned, 0), 'views', coalesce(seen.views, 0),
      'past', coalesce(ev.end_date, ev.start_date) < now()) order by ev.start_date), '[]')
  into events_report
  from ev left join sales on sales.event_id = ev.id left join stock on stock.event_id = ev.id
       left join scans on scans.event_id = ev.id left join seen on seen.subject_id = ev.id;

  -- Views compared with purchases.
  select jsonb_build_object(
    'total', count(*) filter (where v.viewed_on >= (period_start at time zone 'UTC')::date),
    'uniqueViewers', count(distinct v.viewer_hash) filter (where v.viewed_on >= (period_start at time zone 'UTC')::date),
    'previousTotal', count(*) filter (where v.viewed_on < (period_start at time zone 'UTC')::date),
    'bySubject', jsonb_build_object(
      'event', count(*) filter (where v.subject_type = 'event' and v.viewed_on >= (period_start at time zone 'UTC')::date),
      'video', count(*) filter (where v.subject_type = 'video' and v.viewed_on >= (period_start at time zone 'UTC')::date),
      'storefront', count(*) filter (where v.subject_type = 'storefront' and v.viewed_on >= (period_start at time zone 'UTC')::date)),
    'bySource', jsonb_build_object(
      'app', count(*) filter (where v.source = 'app' and v.viewed_on >= (period_start at time zone 'UTC')::date),
      'web', count(*) filter (where v.source = 'web' and v.viewed_on >= (period_start at time zone 'UTC')::date)),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'views', n) order by d) from (
      select c.viewed_on as d, count(*) as n from public.content_views c
      where c.business_id = me and c.viewed_on >= (period_start at time zone 'UTC')::date and c.viewed_on < (period_end at time zone 'UTC')::date + 1
      group by 1) daily_rows), '[]'))
  into views
  from public.content_views v
  where v.business_id = me and v.viewed_on >= (prev_start at time zone 'UTC')::date and v.viewed_on < (period_end at time zone 'UTC')::date + 1;

  return jsonb_build_object(
    'period', jsonb_build_object('start', period_start, 'end', period_end, 'previousStart', prev_start, 'timezone', zone),
    'money', money, 'timeline', timeline, 'products', products, 'categories', categories,
    'customers', customers, 'topCustomers', top_customers, 'places', places,
    'heatmap', heatmap, 'attendance', attendance, 'events', events_report, 'views', views,
    'generatedAt', now());
end $$;
revoke all on function public.business_analytics(timestamptz, timestamptz, text) from public, anon;
grant execute on function public.business_analytics(timestamptz, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------------------
-- CSV export: one row per order line (paid and refunded orders).
-- ---------------------------------------------------------------------------
create function public.business_sales_export(period_start timestamptz, period_end timestamptz, tz text default 'UTC')
returns table (
  order_number text, ordered_at text, payment_status text, buyer_type text, buyer text, event_name text,
  item text, item_type text, quantity numeric, unit_price numeric, line_total numeric,
  order_total numeric, order_fee numeric, order_net numeric, order_discount numeric, currency text
) language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.analytics_business(); zone text := 'UTC';
begin
  if not public.analytics_period_ok(period_start, period_end) then raise exception 'Choose a period of up to 13 months'; end if;
  if tz is not null and exists (select 1 from pg_timezone_names where name = tz) then zone := tz; end if;
  return query
  select o.order_number,
         to_char(o.created_at at time zone zone, 'YYYY-MM-DD HH24:MI'),
         o.payment_status,
         case when o.user_id is not null then 'app' else 'guest' end,
         coalesce(nullif(trim(p.full_name), ''), nullif(trim(p.username), ''), public.mask_email(o.guest_email)),
         e.event_name,
         coalesce(nullif(l ->> 'name', ''), 'Item'),
         coalesce(nullif(l ->> 'type', ''), 'other'),
         greatest(coalesce((l ->> 'quantity')::numeric, 0), 0),
         coalesce((l ->> 'price')::numeric, 0),
         round(greatest(coalesce((l ->> 'quantity')::numeric, 0), 0) * coalesce((l ->> 'price')::numeric, 0), 2),
         o.total_amount,
         case when o.payment_status = 'paid' then round(o.total_amount - public.order_net_amount(o.payment_metadata, o.total_amount), 2) else 0 end,
         case when o.payment_status = 'paid' then public.order_net_amount(o.payment_metadata, o.total_amount) else 0 end,
         coalesce(o.discount_amount, 0),
         o.currency
  from public.orders o
  left join public.profiles p on p.id = o.user_id
  left join public.events e on e.id = o.event_id
  cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items) = 'array' and jsonb_array_length(o.items) > 0 then o.items
                                               else jsonb_build_array(jsonb_build_object('name', 'Order', 'quantity', 1, 'price', o.total_amount)) end) l
  where o.business_id = me and o.payment_status in ('paid', 'refunded')
    and o.created_at >= period_start and o.created_at < period_end
  order by o.created_at, o.order_number
  limit 50000;
end $$;
revoke all on function public.business_sales_export(timestamptz, timestamptz, text) from public, anon;
grant execute on function public.business_sales_export(timestamptz, timestamptz, text) to authenticated;

-- Views and events by start date are read per business.
create index if not exists events_owner_start on public.events (coalesce(business_id, user_id), start_date);
create index if not exists ticket_receipts_owner_kind_event on public.ticket_receipts (owner_id, receipt_kind, event_start_date);

commit;
