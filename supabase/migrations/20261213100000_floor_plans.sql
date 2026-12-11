-- Floor plans: buildings and floors, movable landmarks, a layout photo per floor,
-- more table colours and shapes, and per-night availability blocks.

-- ------------------------------------------------------------- floors and buildings
create or replace function public.floor_features_valid(features jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(features) = 'array' and jsonb_array_length(features) <= 40
    and not exists (
      select 1 from jsonb_array_elements(features) f
       where jsonb_typeof(f) <> 'object'
          or coalesce(f->>'kind', '') not in ('bar', 'dj', 'dance_floor', 'entrance', 'stage', 'stairs', 'toilets', 'cloakroom', 'label')
          or char_length(coalesce(f->>'label', '')) > 30
          or jsonb_typeof(f->'x') <> 'number' or jsonb_typeof(f->'y') <> 'number'
          or jsonb_typeof(f->'w') <> 'number' or jsonb_typeof(f->'h') <> 'number'
          or (f->>'x')::numeric not between 0 and 100 or (f->>'y')::numeric not between 0 and 100
          or (f->>'w')::numeric not between 2 and 100 or (f->>'h')::numeric not between 2 and 100);
$$;

create or replace function public.default_floor_features() returns jsonb
language sql immutable as $$
  select '[
    {"id":"bar","kind":"bar","label":"BAR","x":86,"y":11,"w":20,"h":9},
    {"id":"dj","kind":"dj","label":"DJ","x":6,"y":48,"w":10,"h":20},
    {"id":"dance","kind":"dance_floor","label":"DANCE FLOOR","x":55,"y":52,"w":50,"h":24},
    {"id":"entrance","kind":"entrance","label":"ENTRANCE","x":50,"y":96,"w":30,"h":5}
  ]'::jsonb;
$$;

create table if not exists public.venue_areas (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.profiles(id) on delete cascade,
  building text not null default 'Main building' check (char_length(btrim(building)) between 1 and 60),
  name text not null default 'Main floor' check (char_length(btrim(name)) between 1 and 60),
  sort_order integer not null default 0,
  features jsonb not null default public.default_floor_features() check (public.floor_features_valid(features)),
  background_path text check (background_path is null or char_length(background_path) <= 300),
  background_opacity numeric not null default 0.45 check (background_opacity between 0 and 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (venue_id, building, name)
);
create index if not exists venue_areas_venue on public.venue_areas(venue_id, sort_order);

alter table public.venue_areas enable row level security;
drop policy if exists "areas readable" on public.venue_areas;
create policy "areas readable" on public.venue_areas for select using (true);
drop policy if exists "areas managed by venue" on public.venue_areas;
create policy "areas managed by venue" on public.venue_areas for all to authenticated
  using (public.is_venue_manager(venue_id)) with check (public.is_venue_manager(venue_id));
grant select on public.venue_areas to anon, authenticated;
grant insert, update, delete on public.venue_areas to authenticated;

create or replace function public.touch_venue_area() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists venue_areas_touch on public.venue_areas;
create trigger venue_areas_touch before update on public.venue_areas for each row execute function public.touch_venue_area();

-- ------------------------------------------------------------- tables on a floor
alter table public.venue_tables
  add column if not exists area_id uuid references public.venue_areas(id) on delete restrict,
  add column if not exists map_shape text not null default 'square';

alter table public.venue_tables drop constraint if exists venue_tables_map_color_check;
alter table public.venue_tables drop constraint if exists venue_tables_map_x_check;
alter table public.venue_tables drop constraint if exists venue_tables_map_y_check;
alter table public.venue_tables drop constraint if exists venue_tables_map_shape_check;
alter table public.venue_tables
  add constraint venue_tables_map_color_check check (map_color ~ '^#[0-9a-fA-F]{6}$'),
  add constraint venue_tables_map_x_check check (map_x between 3 and 97),
  add constraint venue_tables_map_y_check check (map_y between 3 and 97),
  add constraint venue_tables_map_shape_check check (map_shape in ('square', 'round', 'long', 'booth'));
create index if not exists venue_tables_area on public.venue_tables(area_id);

-- Every existing venue with tables gets its current layout as "Main floor".
insert into public.venue_areas (venue_id)
select distinct t.venue_id from public.venue_tables t
 where not exists (select 1 from public.venue_areas a where a.venue_id = t.venue_id);
update public.venue_tables t set area_id = (
  select a.id from public.venue_areas a where a.venue_id = t.venue_id order by a.sort_order, a.created_at limit 1)
 where t.area_id is null;

-- A table always sits on a floor of its own venue. Older app versions that send no floor
-- get the venue's first floor, created when needed.
create or replace function public.venue_table_area_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.area_id is null then
    select id into new.area_id from public.venue_areas where venue_id = new.venue_id order by sort_order, created_at limit 1;
    if new.area_id is null then
      insert into public.venue_areas (venue_id) values (new.venue_id) returning id into new.area_id;
    end if;
  elsif not exists (select 1 from public.venue_areas where id = new.area_id and venue_id = new.venue_id) then
    raise exception 'That floor belongs to another venue' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists venue_table_area_guard on public.venue_tables;
create trigger venue_table_area_guard before insert or update of area_id, venue_id on public.venue_tables
  for each row execute function public.venue_table_area_guard();
revoke all on function public.venue_table_area_guard() from public, anon, authenticated;

-- ------------------------------------------------------------- availability blocks
-- A block stops new bookings that START inside it (a night that is closed, a table under repair).
create table if not exists public.venue_table_blocks (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.profiles(id) on delete cascade,
  table_id uuid not null references public.venue_tables(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text check (char_length(reason) <= 120),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '366 days')
);
create index if not exists venue_table_blocks_lookup on public.venue_table_blocks(table_id, starts_at, ends_at);
create index if not exists venue_table_blocks_venue on public.venue_table_blocks(venue_id, starts_at);
alter table public.venue_table_blocks enable row level security;
drop policy if exists "blocks visible to venue" on public.venue_table_blocks;
create policy "blocks visible to venue" on public.venue_table_blocks for select to authenticated
  using (public.is_venue_manager(venue_id));
grant select on public.venue_table_blocks to authenticated;

/**
 * Makes tables unavailable (available = false) or available again for a period.
 * Tables with a live booking starting in the period are left alone and counted as "booked".
 */
create or replace function public.set_table_availability(
  table_keys uuid[], period_start timestamptz, period_end timestamptz, available boolean, reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare venue uuid; changed integer := 0; booked integer := 0; t record;
begin
  if period_end <= period_start or period_end > period_start + interval '366 days' then
    raise exception 'Choose an end after the start, within a year' using errcode = '22023';
  end if;
  if coalesce(array_length(table_keys, 1), 0) = 0 then return jsonb_build_object('changed', 0, 'booked', 0); end if;
  select distinct venue_id into venue from public.venue_tables where id = any(table_keys);
  if venue is null or not public.is_venue_manager(venue)
     or exists (select 1 from public.venue_tables where id = any(table_keys) and venue_id <> venue) then
    raise exception 'Only the venue can change its tables' using errcode = '42501';
  end if;

  for t in select id from public.venue_tables where id = any(table_keys) order by id for update loop
    if available then
      -- Trim or split any block overlapping the period.
      insert into public.venue_table_blocks (venue_id, table_id, starts_at, ends_at, reason, created_by)
      select b.venue_id, b.table_id, b.starts_at, period_start, b.reason, b.created_by
        from public.venue_table_blocks b where b.table_id = t.id and b.starts_at < period_start and b.ends_at > period_start
      union all
      select b.venue_id, b.table_id, period_end, b.ends_at, b.reason, b.created_by
        from public.venue_table_blocks b where b.table_id = t.id and b.starts_at < period_end and b.ends_at > period_end;
      with gone as (
        delete from public.venue_table_blocks b
         where b.table_id = t.id and b.starts_at < period_end and b.ends_at > period_start
        returning 1)
      select changed + case when count(*) > 0 then 1 else 0 end into changed from gone;
    else
      if exists (select 1 from public.table_reservations r where r.table_id = t.id and r.status in ('pending', 'confirmed')
                  and r.starts_at >= period_start and r.starts_at < period_end) then
        booked := booked + 1;
        continue;
      end if;
      if not exists (select 1 from public.venue_table_blocks b where b.table_id = t.id
                      and b.starts_at <= period_start and b.ends_at >= period_end) then
        insert into public.venue_table_blocks (venue_id, table_id, starts_at, ends_at, reason)
        values (venue, t.id, period_start, period_end, nullif(btrim(reason), ''));
        changed := changed + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('changed', changed, 'booked', booked);
end $$;
revoke all on function public.set_table_availability(uuid[], timestamptz, timestamptz, boolean, text) from public, anon;
grant execute on function public.set_table_availability(uuid[], timestamptz, timestamptz, boolean, text) to authenticated;

-- No booking may start inside a block, whichever path creates it.
create or replace function public.reservation_respects_blocks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('pending', 'confirmed') and exists (
       select 1 from public.venue_table_blocks b
        where b.table_id = new.table_id and new.starts_at >= b.starts_at and new.starts_at < b.ends_at) then
    raise exception 'This table is not available at that time' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists reservation_respects_blocks on public.table_reservations;
create trigger reservation_respects_blocks before insert or update of starts_at, table_id on public.table_reservations
  for each row execute function public.reservation_respects_blocks();
revoke all on function public.reservation_respects_blocks() from public, anon, authenticated;

-- Guests see blocks as busy time; "kind" tells new apps a block only stops bookings starting inside it.
drop function if exists public.get_table_availability(uuid, timestamptz, timestamptz);
create function public.get_table_availability(p_venue_id uuid, p_from timestamptz, p_to timestamptz)
returns table (table_id uuid, starts_at timestamptz, ends_at timestamptz, kind text)
language sql stable security definer set search_path = public as $$
  select r.table_id, r.starts_at, r.ends_at, 'booking'
    from public.table_reservations r
   where r.venue_id = p_venue_id and r.status in ('pending', 'confirmed')
     and tstzrange(r.starts_at, r.ends_at, '[)') && tstzrange(p_from, p_to, '[)')
  union all
  select b.table_id, b.starts_at, b.ends_at, 'blocked'
    from public.venue_table_blocks b
   where b.venue_id = p_venue_id and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(p_from, p_to, '[)')
  order by 2;
$$;
grant execute on function public.get_table_availability(uuid, timestamptz, timestamptz) to anon, authenticated;
