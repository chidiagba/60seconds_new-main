-- Seating maps for stadiums, halls and theatres, shared by every organiser in the app.
--
-- An organiser uploads a picture of a venue's seating plan; the app reads the venue, its location,
-- the layout name and the sections from it. Once published, any organiser can use the map for an event.
-- Each section of an event is sold as a ticket product (its price and stock), so payment, QR tickets,
-- check-in, analytics and notifications work as for any ticket. A seat hold on top records which seat
-- each buyer chose; the seat is written on the ticket when it is issued.

-- ------------------------------------------------------------------ library
create table if not exists public.seating_maps (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  venue_name text not null check (char_length(btrim(venue_name)) between 1 and 120),
  address text check (char_length(address) <= 200),
  city text check (char_length(city) <= 80),
  country_code text check (country_code ~ '^[A-Z]{2}$'),
  image_path text not null check (char_length(image_path) between 1 and 300),
  status text not null default 'draft' check (status in ('draft', 'published', 'hidden')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists seating_maps_lookup on public.seating_maps (status, lower(venue_name), lower(city));
create index if not exists seating_maps_owner on public.seating_maps (created_by);

create or replace function public.seat_row_label(i integer, style text) returns text
language sql immutable as $$
  select case when style = 'numbers' then i::text
    when i <= 26 then chr(64 + i)
    else chr(64 + ((i - 1) / 26)) || chr(65 + ((i - 1) % 26)) end;
$$;

create table if not exists public.seating_map_sections (
  id uuid primary key default gen_random_uuid(),
  map_id uuid not null references public.seating_maps(id) on delete cascade,
  key text not null check (key ~ '^[A-Za-z0-9][A-Za-z0-9 _.-]{0,19}$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  kind text not null check (kind in ('seated', 'standing')),
  x numeric not null check (x between 0 and 100),
  y numeric not null check (y between 0 and 100),
  w numeric not null check (w between 1 and 100),
  h numeric not null check (h between 1 and 100),
  rows integer check (rows between 1 and 100),
  seats_per_row integer check (seats_per_row between 1 and 200),
  row_style text not null default 'letters' check (row_style in ('letters', 'numbers')),
  removed_seats text[] not null default '{}' check (cardinality(removed_seats) <= 5000),
  capacity integer check (capacity between 1 and 100000),
  sort_order integer not null default 0,
  unique (map_id, key),
  check ((kind = 'seated' and rows is not null and seats_per_row is not null)
      or (kind = 'standing' and capacity is not null))
);
create index if not exists seating_map_sections_map on public.seating_map_sections (map_id, sort_order);

/** Seats (or places, for standing areas) a section can sell. */
create or replace function public.seating_section_capacity(s public.seating_map_sections) returns integer
language sql immutable as $$
  select case when s.kind = 'standing' then s.capacity
    else greatest(0, s.rows * s.seats_per_row - (
      select count(distinct r) from unnest(s.removed_seats) r
       where split_part(r, ':', 1) = s.key)::integer) end;
$$;

/** Seat keys look like "<section key>:<row label>:<seat number>", e.g. "A:C:12". */
create or replace function public.seating_seat_valid(s public.seating_map_sections, seat text) returns boolean
language sql immutable as $$
  select s.kind = 'seated'
     and split_part(seat, ':', 1) = s.key
     and split_part(seat, ':', 3) ~ '^[1-9][0-9]{0,2}$'
     and split_part(seat, ':', 3)::integer <= s.seats_per_row
     and seat = s.key || ':' || split_part(seat, ':', 2) || ':' || split_part(seat, ':', 3)
     and exists (select 1 from generate_series(1, s.rows) i where public.seat_row_label(i, s.row_style) = split_part(seat, ':', 2))
     and not seat = any(s.removed_seats);
$$;

create or replace function public.seating_seat_label(seat text) returns text
language sql immutable as $$
  select 'Row ' || split_part(seat, ':', 2) || ' · Seat ' || split_part(seat, ':', 3);
$$;

-- Who may add maps: businesses and anyone who has created an event.
create or replace function public.can_create_seating_map() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from public.profiles where id = auth.uid() and user_type = 'business')
    or exists (select 1 from public.events where user_id = auth.uid() or business_id = auth.uid()));
$$;

alter table public.seating_maps enable row level security;
alter table public.seating_map_sections enable row level security;

drop policy if exists "maps readable" on public.seating_maps;
create policy "maps readable" on public.seating_maps for select
  using (status = 'published' or created_by = auth.uid());
drop policy if exists "maps created by organisers" on public.seating_maps;
create policy "maps created by organisers" on public.seating_maps for insert to authenticated
  with check (created_by = auth.uid() and status = 'draft' and public.can_create_seating_map());
drop policy if exists "draft maps edited by creator" on public.seating_maps;
create policy "draft maps edited by creator" on public.seating_maps for update to authenticated
  using (created_by = auth.uid() and status = 'draft') with check (created_by = auth.uid() and status = 'draft');
drop policy if exists "draft maps deleted by creator" on public.seating_maps;
create policy "draft maps deleted by creator" on public.seating_maps for delete to authenticated
  using (created_by = auth.uid() and status = 'draft');

drop policy if exists "sections readable with map" on public.seating_map_sections;
create policy "sections readable with map" on public.seating_map_sections for select
  using (exists (select 1 from public.seating_maps m where m.id = map_id and (m.status = 'published' or m.created_by = auth.uid())));
drop policy if exists "draft sections edited by creator" on public.seating_map_sections;
create policy "draft sections edited by creator" on public.seating_map_sections for all to authenticated
  using (exists (select 1 from public.seating_maps m where m.id = map_id and m.created_by = auth.uid() and m.status = 'draft'))
  with check (exists (select 1 from public.seating_maps m where m.id = map_id and m.created_by = auth.uid() and m.status = 'draft'));

grant select on public.seating_maps, public.seating_map_sections to anon, authenticated;
grant insert, update, delete on public.seating_maps, public.seating_map_sections to authenticated;

create or replace function public.touch_seating_map() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists seating_maps_touch on public.seating_maps;
create trigger seating_maps_touch before update on public.seating_maps for each row execute function public.touch_seating_map();

-- Storage: public pictures under "<user id>/…".
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('seating-maps', 'seating-maps', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "seating maps public read" on storage.objects;
create policy "seating maps public read" on storage.objects for select using (bucket_id = 'seating-maps');
drop policy if exists "seating maps own upload" on storage.objects;
create policy "seating maps own upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'seating-maps' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "seating maps own delete" on storage.objects;
create policy "seating maps own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'seating-maps' and (storage.foldername(name))[1] = auth.uid()::text);

create or replace function public.publish_seating_map(map_key uuid) returns public.seating_maps
language plpgsql security definer set search_path = public as $$
declare m public.seating_maps;
begin
  select * into m from public.seating_maps where id = map_key for update;
  if not found or m.created_by is distinct from auth.uid() then raise exception 'Only the person who added this seating plan can publish it' using errcode = '42501'; end if;
  if not exists (select 1 from public.seating_map_sections where map_id = m.id) then
    raise exception 'Add at least one section before publishing' using errcode = '22023';
  end if;
  update public.seating_maps set status = 'published', published_at = coalesce(published_at, now()) where id = m.id returning * into m;
  return m;
end $$;

/** Hides a published map from the library; events already using it keep it. */
create or replace function public.hide_seating_map(map_key uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.seating_maps set status = 'hidden' where id = map_key and created_by = auth.uid() and status = 'published';
  if not found then raise exception 'Only the person who added this seating plan can hide it' using errcode = '42501'; end if;
end $$;

/** A private, editable copy of any visible map (published maps cannot change: events rely on them). */
create or replace function public.copy_seating_map(map_key uuid, new_name text default null) returns public.seating_maps
language plpgsql security definer set search_path = public as $$
declare m public.seating_maps; copy public.seating_maps;
begin
  if not public.can_create_seating_map() then raise exception 'Create an event or a business profile first' using errcode = '42501'; end if;
  select * into m from public.seating_maps where id = map_key and (status = 'published' or created_by = auth.uid());
  if not found then raise exception 'Seating plan not found' using errcode = 'P0002'; end if;
  insert into public.seating_maps (created_by, name, venue_name, address, city, country_code, image_path)
  values (auth.uid(), coalesce(nullif(btrim(new_name), ''), left(m.name || ' (copy)', 80)), m.venue_name, m.address, m.city, m.country_code, m.image_path)
  returning * into copy;
  insert into public.seating_map_sections (map_id, key, name, kind, x, y, w, h, rows, seats_per_row, row_style, removed_seats, capacity, sort_order)
  select copy.id, key, name, kind, x, y, w, h, rows, seats_per_row, row_style, removed_seats, capacity, sort_order
    from public.seating_map_sections where map_id = m.id;
  return copy;
end $$;

-- ------------------------------------------------------------------ events
create table if not exists public.event_seat_sections (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  map_id uuid not null references public.seating_maps(id) on delete restrict,
  section_id uuid not null references public.seating_map_sections(id) on delete restrict,
  product_id uuid not null unique references public.products(id) on delete cascade,
  unique (event_id, section_id)
);
create index if not exists event_seat_sections_event on public.event_seat_sections (event_id);

create table if not exists public.event_seat_holds (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  section_id uuid not null references public.seating_map_sections(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  seat_key text not null,
  state text not null default 'held' check (state in ('held', 'confirmed', 'released')),
  receipt_id uuid references public.ticket_receipts(id) on delete set null,
  created_at timestamptz not null default now()
);
-- One live hold per seat per event: concurrent checkouts for the same seat cannot both succeed.
create unique index if not exists event_seat_holds_one_per_seat on public.event_seat_holds (event_id, seat_key) where state in ('held', 'confirmed');
create index if not exists event_seat_holds_order on public.event_seat_holds (order_id, product_id, state);

alter table public.event_seat_sections enable row level security;
alter table public.event_seat_holds enable row level security;
-- No direct access: buyers and organisers use the functions below.

alter table public.ticket_receipts add column if not exists seat_label text;

/** Published maps, best matches first: venue, city or layout name containing the words searched. */
create or replace function public.search_seating_maps(query text default null, near_city text default null, max_results integer default 30)
returns table (id uuid, name text, venue_name text, address text, city text, country_code text, image_path text,
  status text, mine boolean, sections integer, capacity bigint, events_using bigint, score integer)
language sql stable security definer set search_path = public as $$
  with words as (
    select distinct w from regexp_split_to_table(lower(coalesce(query, '')), '[^[:alnum:]]+') w where char_length(w) >= 2
  ), maps as (
    select m.*, (m.created_by = auth.uid()) as is_mine,
      (select count(*) from words w where lower(m.venue_name || ' ' || m.name || ' ' || coalesce(m.city, '') || ' ' || coalesce(m.address, '')) like '%' || w.w || '%')::integer
        + case when near_city is not null and lower(m.city) = lower(btrim(near_city)) then 2 else 0 end as hits
      from public.seating_maps m
     where m.status = 'published' or (m.created_by = auth.uid() and m.status <> 'hidden')
  )
  select m.id, m.name, m.venue_name, m.address, m.city, m.country_code, m.image_path, m.status, coalesce(m.is_mine, false),
    (select count(*) from public.seating_map_sections s where s.map_id = m.id)::integer,
    (select coalesce(sum(public.seating_section_capacity(s)), 0) from public.seating_map_sections s where s.map_id = m.id),
    (select count(distinct es.event_id) from public.event_seat_sections es where es.map_id = m.id),
    m.hits
    from maps m
   where (select count(*) from words) = 0 or m.hits > 0 or (near_city is not null and lower(m.city) = lower(btrim(near_city)))
   order by m.hits desc, m.is_mine desc, m.published_at desc nulls last, m.created_at desc
   limit least(greatest(coalesce(max_results, 30), 1), 100);
$$;


/** The seating plan of an event with prices and how many places are left in each section. */
create or replace function public.event_seating(event_key uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when m.id is null then null else jsonb_build_object(
    'map', jsonb_build_object('id', m.id, 'name', m.name, 'venueName', m.venue_name, 'city', m.city, 'imagePath', m.image_path),
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'key', s.key, 'name', s.name, 'kind', s.kind, 'x', s.x, 'y', s.y, 'w', s.w, 'h', s.h,
        'rows', s.rows, 'seatsPerRow', s.seats_per_row, 'rowStyle', s.row_style, 'removedSeats', to_jsonb(s.removed_seats),
        'capacity', public.seating_section_capacity(s),
        'productId', p.id, 'price', p.price, 'currency', coalesce(p.currency, e.currency), 'onSale', p.is_active,
        'available', greatest(coalesce(p.available_quantity, 0), 0)) order by s.sort_order, s.key)
        from public.event_seat_sections es
        join public.seating_map_sections s on s.id = es.section_id
        join public.products p on p.id = es.product_id
       where es.event_id = e.id), '[]'::jsonb)) end
  from public.events e
  left join lateral (select es.map_id from public.event_seat_sections es where es.event_id = e.id limit 1) link on true
  left join public.seating_maps m on m.id = link.map_id
  where e.id = event_key and (e.is_public or e.user_id = auth.uid() or e.business_id = auth.uid());
$$;

/** Seats of one section that are already taken (held in a checkout or sold). No buyer details. */
create or replace function public.event_section_taken_seats(event_key uuid, section_key uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(h.seat_key order by h.seat_key), '{}')
    from public.event_seat_holds h join public.events e on e.id = h.event_id
   where h.event_id = event_key and h.section_id = section_key and h.state in ('held', 'confirmed')
     and (e.is_public or e.user_id = auth.uid() or e.business_id = auth.uid());
$$;

/**
 * The organiser picks a seating plan for the event and a price for each section.
 * sections: [{ "sectionId": uuid, "price": number, "onSale": boolean }]
 */
create or replace function public.configure_event_seating(event_key uuid, map_key uuid, sections jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.events; m public.seating_maps; s public.seating_map_sections; item jsonb; link public.event_seat_sections;
  product_key uuid; amount numeric; selling boolean; current_map uuid;
begin
  select * into e from public.events where id = event_key for update;
  if not found or auth.uid() is null or auth.uid() not in (e.user_id, coalesce(e.business_id, e.user_id)) then
    raise exception 'Only the organiser can set up seating for this event' using errcode = '42501';
  end if;
  select * into m from public.seating_maps where id = map_key and (status = 'published' or created_by = auth.uid());
  if not found then raise exception 'Seating plan not found' using errcode = 'P0002'; end if;
  if m.status = 'draft' then raise exception 'Publish the seating plan before using it for an event' using errcode = '22023'; end if;
  if sections is null or jsonb_typeof(sections) <> 'array' or jsonb_array_length(sections) > 200 then
    raise exception 'Invalid sections' using errcode = '22023';
  end if;

  select map_id into current_map from public.event_seat_sections where event_id = e.id limit 1;
  if current_map is not null and current_map <> m.id then
    if exists (select 1 from public.event_seat_holds where event_id = e.id and state in ('held', 'confirmed'))
       or exists (select 1 from public.event_seat_sections es join public.products p on p.id = es.product_id
                   where es.event_id = e.id and coalesce(p.sold_quantity, 0) > 0) then
      raise exception 'Seats are already sold on the current seating plan; it cannot be swapped' using errcode = '22023';
    end if;
    update public.products set is_active = false where id in (select product_id from public.event_seat_sections where event_id = e.id);
    delete from public.event_seat_sections where event_id = e.id;
  end if;

  for item in select value from jsonb_array_elements(sections) loop
    select * into s from public.seating_map_sections where id = (item->>'sectionId')::uuid and map_id = m.id;
    if not found then raise exception 'Section not on this seating plan' using errcode = '22023'; end if;
    amount := round((item->>'price')::numeric, 2);
    selling := coalesce((item->>'onSale')::boolean, true);
    if amount is null or amount <= 0 or amount > 10000000 then
      raise exception 'Set a price above zero for %', s.name using errcode = '22023';
    end if;
    select * into link from public.event_seat_sections where event_id = e.id and section_id = s.id;
    if found then
      update public.products set price = amount, is_active = selling, name = left(s.name, 120), updated_at = now() where id = link.product_id;
    else
      insert into public.products (event_id, business_id, name, description, price, currency, type, available_quantity, sold_quantity, is_active)
      values (e.id, coalesce(e.business_id, e.user_id), left(s.name, 120),
              case when s.kind = 'seated' then 'Reserved seating · ' || m.venue_name else 'Standing area · ' || m.venue_name end,
              amount, e.currency, 'ticket', public.seating_section_capacity(s), 0, selling)
      returning id into product_key;
      insert into public.event_seat_sections (event_id, map_id, section_id, product_id) values (e.id, m.id, s.id, product_key);
    end if;
  end loop;
  return public.event_seating(e.id);
end $$;

/** Removes the seating plan from an event when nothing has been sold on it. */
create or replace function public.clear_event_seating(event_key uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e public.events;
begin
  select * into e from public.events where id = event_key for update;
  if not found or auth.uid() is null or auth.uid() not in (e.user_id, coalesce(e.business_id, e.user_id)) then
    raise exception 'Only the organiser can change seating for this event' using errcode = '42501';
  end if;
  if exists (select 1 from public.event_seat_holds where event_id = e.id and state in ('held', 'confirmed'))
     or exists (select 1 from public.event_seat_sections es join public.products p on p.id = es.product_id where es.event_id = e.id and coalesce(p.sold_quantity, 0) > 0) then
    raise exception 'Seats are already sold; the seating plan stays. Stop sales per section instead' using errcode = '22023';
  end if;
  update public.products set is_active = false where id in (select product_id from public.event_seat_sections where event_id = e.id);
  delete from public.event_seat_sections where event_id = e.id;
end $$;

-- ------------------------------------------------------------------ seats in checkout
/** The first free seats of a section, row by row. */
create or replace function public.seating_best_available(event_key uuid, s public.seating_map_sections, wanted integer) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(seat order by r, n), '{}') from (
    select s.key || ':' || public.seat_row_label(r, s.row_style) || ':' || n as seat, r, n
      from generate_series(1, s.rows) r cross join generate_series(1, s.seats_per_row) n
     where not (s.key || ':' || public.seat_row_label(r, s.row_style) || ':' || n) = any(s.removed_seats)
       and not exists (select 1 from public.event_seat_holds h where h.event_id = event_key and h.state in ('held', 'confirmed')
                        and h.seat_key = s.key || ':' || public.seat_row_label(r, s.row_style) || ':' || n)
     order by r, n limit wanted) free;
$$;

/**
 * Holds the seats a buyer chose (items carry "seats": [...]). A seated section bought without
 * choosing seats gets the best available ones. Fails the whole checkout if a seat is taken.
 */
create or replace function public.hold_event_seats(o public.orders, requested_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare line jsonb; s public.seating_map_sections; link public.event_seat_sections; qty integer; chosen text[]; seat text;
begin
  for line in select value from jsonb_array_elements(o.items) loop
    select * into link from public.event_seat_sections where event_id = o.event_id and product_id = (line->>'product_id')::uuid;
    if not found then continue; end if;
    select * into s from public.seating_map_sections where id = link.section_id;
    if s.kind <> 'seated' then continue; end if;
    qty := (line->>'quantity')::integer;
    select coalesce(array_agg(distinct v), '{}') into chosen
      from jsonb_array_elements(coalesce(requested_items, '[]')) r,
           jsonb_array_elements_text(case when jsonb_typeof(r.value->'seats') = 'array' then r.value->'seats' else '[]' end) v
     where lower(r.value->>'id') = lower(link.product_id::text);
    if cardinality(chosen) = 0 then
      chosen := public.seating_best_available(o.event_id, s, qty);
      if cardinality(chosen) < qty then raise exception 'Not enough seats left in %', s.name; end if;
    elsif cardinality(chosen) <> qty then
      raise exception 'Choose % seat(s) in %', qty, s.name;
    end if;
    foreach seat in array chosen loop
      if not public.seating_seat_valid(s, seat) then raise exception 'Seat % is not on the plan', seat; end if;
      begin
        insert into public.event_seat_holds (event_id, section_id, product_id, order_id, seat_key)
        values (o.event_id, s.id, link.product_id, o.id, seat);
      exception when unique_violation then
        raise exception '% in % was just taken. Please choose another seat', public.seating_seat_label(seat), s.name;
      end;
    end loop;
  end loop;
end $$;

-- reserve_event_order (used by every event checkout path) now also holds seats.
do $$
begin
  if to_regprocedure('public.reserve_event_order_without_seats(uuid,text,jsonb,jsonb)') is null then
    alter function public.reserve_event_order(uuid, text, jsonb, jsonb) rename to reserve_event_order_without_seats;
  end if;
end $$;
revoke all on function public.reserve_event_order_without_seats(uuid, text, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.reserve_event_order(event_key uuid, buyer_email text, requested_items jsonb, requested_tables jsonb)
returns public.orders language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  o := public.reserve_event_order_without_seats(event_key, buyer_email, requested_items, requested_tables);
  perform public.hold_event_seats(o, requested_items);
  return o;
end $$;
revoke all on function public.reserve_event_order(uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_event_order(uuid, text, jsonb, jsonb) to service_role;

/**
 * When a ticket for a seated section is issued, it takes one of the order's held seats
 * (or the best available seat, for tickets bought without choosing) and shows it on the ticket.
 */
create or replace function public.assign_receipt_seat() returns trigger
language plpgsql security definer set search_path = public as $$
declare link public.event_seat_sections; s public.seating_map_sections; hold public.event_seat_holds; seat text;
begin
  if new.product_id is null or new.receipt_kind <> 'ticket' then return null; end if;
  select * into link from public.event_seat_sections where product_id = new.product_id;
  if not found then return null; end if;
  select * into s from public.seating_map_sections where id = link.section_id;
  if s.kind <> 'seated' then
    update public.ticket_receipts set seat_label = s.name || ' · Standing' where id = new.id;
    return null;
  end if;
  perform 1 from public.products where id = new.product_id for update;
  select * into hold from public.event_seat_holds
   where order_id = new.order_id and product_id = new.product_id and state = 'held' and receipt_id is null
   order by seat_key limit 1 for update;
  if not found then
    seat := (public.seating_best_available(link.event_id, s, 1))[1];
    if seat is null then
      raise notice 'No free seat left in % for receipt %', s.name, new.id;
      return null;
    end if;
    insert into public.event_seat_holds (event_id, section_id, product_id, order_id, seat_key)
    values (link.event_id, s.id, new.product_id, new.order_id, seat) returning * into hold;
  end if;
  update public.event_seat_holds set state = 'confirmed', receipt_id = new.id where id = hold.id;
  update public.ticket_receipts
     set seat_label = s.name || ' · ' || public.seating_seat_label(hold.seat_key),
         ticket_title = left(coalesce(ticket_title, s.name) || ' · ' || public.seating_seat_label(hold.seat_key), 200)
   where id = new.id;
  return null;
end $$;
drop trigger if exists assign_receipt_seat on public.ticket_receipts;
create trigger assign_receipt_seat after insert on public.ticket_receipts for each row execute function public.assign_receipt_seat();

/** Seats come free again when a checkout fails or expires, or the order is refunded or cancelled. */
create or replace function public.release_order_seats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.payment_status in ('failed', 'cancelled', 'expired') or (new.status = 'cancelled' and new.payment_status <> 'paid') then
    update public.event_seat_holds set state = 'released' where order_id = new.id and state = 'held';
  elsif new.payment_status = 'refunded' then
    update public.event_seat_holds set state = 'released' where order_id = new.id and state in ('held', 'confirmed');
  end if;
  return null;
end $$;
drop trigger if exists release_order_seats on public.orders;
create trigger release_order_seats after update of payment_status, status on public.orders
  for each row when (old.payment_status is distinct from new.payment_status or old.status is distinct from new.status)
  execute function public.release_order_seats();

-- Stock of a seated section can never exceed its free seats, whichever screen edits the product.
create or replace function public.cap_seat_section_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare cap integer;
begin
  select public.seating_section_capacity(s) into cap
    from public.event_seat_sections es join public.seating_map_sections s on s.id = es.section_id
   where es.product_id = new.id;
  if cap is not null and coalesce(new.available_quantity, 0) + coalesce(new.sold_quantity, 0) > cap then
    new.available_quantity := greatest(0, cap - coalesce(new.sold_quantity, 0));
  end if;
  return new;
end $$;
drop trigger if exists cap_seat_section_stock on public.products;
create trigger cap_seat_section_stock before update of available_quantity, sold_quantity on public.products
  for each row execute function public.cap_seat_section_stock();
revoke all on function public.cap_seat_section_stock() from public, anon, authenticated;

revoke all on function public.can_create_seating_map() from public, anon;
grant execute on function public.can_create_seating_map() to authenticated;
revoke all on function public.hold_event_seats(public.orders, jsonb) from public, anon, authenticated;
revoke all on function public.seating_best_available(uuid, public.seating_map_sections, integer) from public, anon, authenticated;
revoke all on function public.assign_receipt_seat() from public, anon, authenticated;
revoke all on function public.release_order_seats() from public, anon, authenticated;
revoke all on function public.publish_seating_map(uuid), public.hide_seating_map(uuid), public.copy_seating_map(uuid, text),
  public.configure_event_seating(uuid, uuid, jsonb), public.clear_event_seating(uuid) from public, anon;
grant execute on function public.publish_seating_map(uuid), public.hide_seating_map(uuid), public.copy_seating_map(uuid, text),
  public.configure_event_seating(uuid, uuid, jsonb), public.clear_event_seating(uuid) to authenticated;
grant execute on function public.search_seating_maps(text, text, integer), public.event_seating(uuid),
  public.event_section_taken_seats(uuid, uuid) to anon, authenticated;
