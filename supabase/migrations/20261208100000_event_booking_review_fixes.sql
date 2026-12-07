-- Apply AFTER all earlier migrations; do not edit historical production migrations.
begin;
alter table public.events add column if not exists timezone text not null default 'UTC';
alter table public.event_tables add column if not exists booking_duration_minutes integer not null default 120
 check (booking_duration_minutes between 30 and 1440 and booking_duration_minutes % 30=0);
create or replace function public.validate_event_timezone() returns trigger language plpgsql set search_path=public as $$
begin
 if not exists(select 1 from pg_timezone_names where name=new.timezone) then raise exception 'Choose a valid IANA event time zone'; end if;
 return new;
end $$;
create trigger validate_event_timezone before insert or update of timezone on public.events for each row execute function public.validate_event_timezone();
create or replace function public.event_table_slot_inventory(event_key uuid,arrival timestamptz)
returns table(id uuid,name text,seats integer,seat_price numeric,available_seats bigint,whole_table boolean)
language plpgsql stable security definer set search_path=public as $$
declare e public.events;
begin
 select * into e from public.events where events.id=event_key;
 if not found or not e.is_public or e.status not in ('open','published') or arrival is null
 or arrival<=now() or arrival<e.start_date or arrival>=coalesce(e.end_date,e.start_date+interval '6 hours')
 or extract(second from arrival)<>0 or extract(minute from arrival at time zone e.timezone)::integer not in (0,30)
 then raise exception using errcode='P0001',message='Choose an available half-hour slot within the event dates'; end if;
 return query select t.id,t.name,t.seats,t.seat_price,
 greatest(0,t.seats-coalesce((select sum(b.seats) from public.event_table_bookings b
 where b.table_id=t.id and b.state in ('held','confirmed')
 and (b.starts_at is null or (b.starts_at<arrival+make_interval(mins=>t.booking_duration_minutes) and b.ends_at>arrival))),0)),t.whole_table
 from public.event_tables t where t.event_id=event_key and t.is_active
 and arrival+make_interval(mins=>t.booking_duration_minutes)<=coalesce(e.end_date,e.start_date+interval '6 hours');
end $$;
revoke all on function public.event_table_slot_inventory(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.event_table_slot_inventory(uuid,timestamptz) to service_role;

create or replace function public.reserve_event_order(event_key uuid,buyer_email text,requested_items jsonb,requested_tables jsonb)
returns public.orders language plpgsql security definer set search_path=public as $$
declare e public.events; o public.orders; t public.event_tables; item jsonb; qty integer; booked integer; allocated integer; digits integer; unit numeric; total numeric; lines jsonb; arrival timestamptz; departure timestamptz;
begin
 select * into e from public.events where id=event_key and is_public and status in ('open','published') for share;
 if not found or now()>=coalesce(e.end_date,e.start_date+interval '6 hours') then raise exception 'This event is no longer accepting bookings'; end if;
 if buyer_email is null or trim(buyer_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(buyer_email)>254 then raise exception 'Enter a valid email address'; end if;
 if requested_items is null or jsonb_typeof(requested_items)<>'array' or requested_tables is null or jsonb_typeof(requested_tables)<>'array' then raise exception 'Invalid basket'; end if;
 if jsonb_array_length(requested_tables)>20 then raise exception 'Too many tables'; end if;
 if jsonb_array_length(requested_items)>0 then
 o:=public.reserve_guest_order(event_key,trim(buyer_email),requested_items);
 else
 if jsonb_array_length(requested_tables)=0 then raise exception 'Select tickets, products or table seats'; end if;
 insert into public.orders(user_id,business_id,event_id,video_id,guest_email,items,subtotal,total_amount,currency,status,payment_status,payment_method)
 values(null,coalesce(e.business_id,e.user_id),e.id,e.video_id,lower(trim(buyer_email)),'[]',0,0,upper(e.currency),'pending','pending','stripe') returning * into o;
 insert into public.guest_checkouts(order_id) values(o.id);
 end if;
 total:=o.total_amount; lines:=o.items;
 digits:=case when upper(e.currency) in ('BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF') then 0 else 2 end;
 for item in select jsonb_build_object('id',value->>'id','startsAt',value->>'startsAt','quantity',sum((value->>'quantity')::integer)) from jsonb_array_elements(requested_tables) group by value->>'id',value->>'startsAt' order by value->>'id',value->>'startsAt' loop
 arrival:=nullif(item->>'startsAt','')::timestamptz;
 qty:=(item->>'quantity')::integer;
 if qty is null or qty not between 1 and 500 then raise exception 'Invalid seat count'; end if;
 select * into t from public.event_tables where id=(item->>'id')::uuid and event_id=e.id and is_active for update;
 if not found then raise exception 'Table unavailable'; end if;
 departure:=arrival + make_interval(mins=>t.booking_duration_minutes);
 if arrival is not null and (arrival<=now() or arrival<e.start_date or departure>coalesce(e.end_date,e.start_date+interval '6 hours')
   or extract(second from arrival)<>0 or extract(minute from arrival at time zone e.timezone)::integer not in (0,30)) then
   raise exception 'Choose an available half-hour slot within the event dates';
 end if;
 -- Legacy requests are event-wide holds. Reject explicitly once slotted bookings
 -- exist, rather than presenting availability that the old client cannot use.
 if arrival is null and exists(select 1 from public.event_table_bookings where table_id=t.id and state in ('held','confirmed') and starts_at is not null and ends_at>now()) then
   raise exception 'Please update the app to choose a table booking time';
 end if;
 select coalesce(sum(seats),0) into allocated from public.event_table_bookings where table_id=t.id and state in ('held','confirmed') and (arrival is null or starts_at is null or (starts_at<departure and ends_at>arrival));
 if t.whole_table and (qty<>1 or allocated>0) then raise exception 'This table must be booked as one whole table'; end if;
 booked:=case when t.whole_table then t.seats else qty end;
 if t.seats-allocated<booked then raise exception 'Not enough seats available at %',t.name; end if;
 unit:=round(t.seat_price*1.04,digits);
 if unit<=0 then raise exception 'Seat price is too low for this currency'; end if;
 insert into public.event_table_bookings(table_id,event_id,order_id,guest_email,seats,table_name,unit_price,currency,starts_at,ends_at)
 values(t.id,e.id,o.id,o.guest_email,booked,t.name || coalesce(' · ' || to_char(arrival at time zone e.timezone,'YYYY-MM-DD HH24:MI') || ' ' || e.timezone,''),unit*qty/booked,o.currency,arrival,departure);
 lines:=lines || jsonb_build_array(jsonb_build_object('table_id',t.id,'name',t.name || coalesce(' · ' || to_char(arrival at time zone e.timezone,'YYYY-MM-DD HH24:MI') || ' ' || e.timezone,'') || case when t.whole_table then ' — whole table' else ' — seat' end,'quantity',qty,'price',unit,'type','table'));
 total:=total+unit*qty;
 end loop;
 update public.orders set items=lines,subtotal=total,total_amount=total where id=o.id returning * into o;
 return o;
end $$;
revoke all on function public.reserve_event_order(uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.reserve_event_order(uuid,text,jsonb,jsonb) to service_role;


-- A booking in one slot must not hide a table on every other date.
create or replace function public.event_table_inventory(event_key uuid) returns table(id uuid,name text,seats integer,seat_price numeric,available_seats bigint,whole_table boolean)
language sql stable security definer set search_path=public as $$
 select t.id,t.name,t.seats,t.seat_price,
 case when exists(select 1 from public.event_table_bookings b where b.table_id=t.id and b.state in ('held','confirmed') and b.starts_at is not null and b.ends_at>now()) then 0::bigint
 else greatest(0,t.seats-coalesce((select sum(b.seats) from public.event_table_bookings b where b.table_id=t.id and b.state in ('held','confirmed') and b.starts_at is null),0)) end,t.whole_table
 from public.event_tables t join public.events e on e.id=t.event_id
 where t.event_id=event_key and t.is_active and e.is_public and e.status in ('open','published')
 and coalesce(e.end_date,e.start_date+interval '6 hours')>now();
$$;
revoke all on function public.event_table_inventory(uuid) from public,anon,authenticated;
grant execute on function public.event_table_inventory(uuid) to service_role;

-- Read-only discovery: no relationship embeds and no exposure of booking/customer rows.
create or replace function public.public_deals_events(page_size integer default 60, page_offset integer default 0)
returns jsonb language sql stable security definer set search_path = public
as $$
  with eligible as (
    select e.*, offers.product_count, inventory.table_count
    from public.events e
    cross join lateral (
      select count(*)::integer as product_count from public.products p
      where p.event_id = e.id and p.is_active and p.available_quantity > 0 and p.price > 0
    ) offers
    cross join lateral (
      select count(*)::integer as table_count from public.event_tables t
      where t.event_id=e.id and t.is_active and t.seat_price>0 and exists (
        select 1 from generate_series(
          date_trunc('hour',greatest(e.start_date,now())),
          coalesce(e.end_date,e.start_date+interval '6 hours')-make_interval(mins=>t.booking_duration_minutes), interval '15 minutes') slot(arrival)
        where slot.arrival>=e.start_date and slot.arrival>now() and extract(minute from slot.arrival at time zone e.timezone)::integer in (0,30)
          and t.seats-coalesce((select sum(b.seats) from public.event_table_bookings b
            where b.table_id=t.id and b.state in ('held','confirmed') and
            (b.starts_at is null or (b.starts_at<slot.arrival+make_interval(mins=>t.booking_duration_minutes) and b.ends_at>slot.arrival))),0)
            >=case when t.whole_table then t.seats else 1 end
      )
    ) inventory
    where e.is_public and e.status in ('open', 'published')
      and coalesce(e.end_date, e.start_date+interval '6 hours') > now()
      and (offers.product_count > 0 or inventory.table_count > 0)
  ), page as (
    select * from eligible order by created_at desc, id
    limit least(greatest(page_size, 1), 100) + 1 offset greatest(page_offset, 0)
  ), visible as (
    select * from page order by created_at desc, id limit least(greatest(page_size, 1), 100)
  )
  select jsonb_build_object(
    'hasMore', (select count(*) from page) > least(greatest(page_size, 1), 100),
    'events', coalesce((select jsonb_agg((select jsonb_object_agg(field.key, field.value)
      from jsonb_each(to_jsonb(e)) field where field.key = any(array[
        'id','user_id','creator_id','event_name','description','start_date','end_date',
        'location_name','location_city','location_latitude','location_longitude',
        'max_attendees','current_attendees','ticket_price','currency','image_url',
        'category','hashtags','video_id','business_id','is_public','requires_approval',
        'status','timezone','created_at','updated_at','product_count','table_count'
      ])) || jsonb_build_object(
      'has_products', e.product_count > 0, 'has_tables', e.table_count > 0,
      'image_url', case when exists(select 1 from public.videos v where v.id=e.video_id and v.moderation_status not in ('approved','legacy') and v.thumbnail_url=e.image_url) then null else e.image_url end,
      'video', (select jsonb_build_object('id', v.id, 'title', v.title, 'thumbnail_url', v.thumbnail_url, 'video_url', v.video_url)
        from public.videos v where v.id = e.video_id and v.moderation_status in ('approved','legacy')),
      'creator', (select jsonb_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name, 'avatar_url', p.avatar_url)
        from public.profiles p where p.id = coalesce(nullif(to_jsonb(e)->>'creator_id','')::uuid, e.user_id))
    ) order by e.created_at desc, e.id) from visible e), '[]'::jsonb)
  );
$$;
revoke all on function public.public_deals_events(integer, integer) from public, anon, authenticated;
grant execute on function public.public_deals_events(integer, integer) to service_role;

-- Editing a reusable table checks peak occupancy rather than adding unrelated slots.
create or replace function public.save_legacy_event_table(event_key uuid, table_key uuid, table_name text, seat_count integer, price numeric, active boolean)
returns public.event_tables language plpgsql security definer set search_path=public as $$
declare t public.event_tables; allocated integer;
begin
 if not exists(select 1 from public.events e join public.profiles p on p.id=coalesce(e.business_id,e.user_id)
 where e.id=event_key and p.id=auth.uid() and p.user_type='business') then raise exception 'Only the event owner can manage tables'; end if;
 if table_key is null then
 insert into public.event_tables(event_id,name,seats,seat_price,is_active) values(event_key,trim(table_name),seat_count,price,active) returning * into t;
 else
 select * into t from public.event_tables where id=table_key and event_id=event_key for update;
 if not found then raise exception 'Table not found'; end if;
 select coalesce(max((select sum(b.seats) from public.event_table_bookings b
 where b.table_id=t.id and b.state in ('held','confirmed')
 and (b.starts_at is null or (b.ends_at>now() and b.starts_at<=points.point and b.ends_at>points.point)))),0) into allocated
 from (select starts_at as point from public.event_table_bookings where table_id=t.id and starts_at is not null and ends_at>now() and state in ('held','confirmed') union all select now()) points;
 if seat_count < allocated then raise exception 'Capacity cannot be lower than held or paid seats (%)',allocated; end if;
 update public.event_tables set name=trim(table_name),seats=seat_count,seat_price=price,is_active=active where id=t.id returning * into t;
 end if;
 return t;
end $$;

revoke all on function public.save_legacy_event_table(uuid,uuid,text,integer,numeric,boolean) from public,anon,authenticated;

-- Keep the existing RPC signature usable by older business apps.
create or replace function public.configure_event_table(event_key uuid,table_key uuid,table_name text,seat_count integer,price numeric,active boolean,exclusive boolean,duration_minutes integer)
returns public.event_tables language plpgsql security definer set search_path=public as $$
declare t public.event_tables;
begin
 if duration_minutes is null or duration_minutes not between 30 and 1440 or duration_minutes % 30<>0 then raise exception 'Duration must be 30–1440 minutes, in half-hour steps'; end if;
 t:=public.save_event_table(event_key,table_key,table_name,seat_count,price,active,exclusive);
 update public.event_tables set booking_duration_minutes=duration_minutes where id=t.id returning * into t;
 return t;
end $$;
revoke all on function public.configure_event_table(uuid,uuid,text,integer,numeric,boolean,boolean,integer) from public,anon,authenticated;
grant execute on function public.configure_event_table(uuid,uuid,text,integer,numeric,boolean,boolean,integer) to authenticated;
commit;
