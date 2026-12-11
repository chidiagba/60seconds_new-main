-- Exclude finished time slots from legacy event-wide capacity checks.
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
 select coalesce(sum(seats),0) into allocated from public.event_table_bookings where table_id=t.id and state in ('held','confirmed') and ((arrival is null and (starts_at is null or ends_at>now())) or (arrival is not null and (starts_at is null or (starts_at<departure and ends_at>arrival))));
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
