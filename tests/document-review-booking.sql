\set ON_ERROR_STOP on
begin;
create function pg_temp.check_result(ok boolean, label text) returns void language plpgsql as $$ begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
insert into auth.users(id,email) values('de700000-0000-0000-0000-000000000001','review-dec7@example.test');
insert into public.profiles(id,email,user_type,country_code) values('de700000-0000-0000-0000-000000000001','review-dec7@example.test','business','CH');
insert into public.events(id,user_id,business_id,event_name,start_date,end_date,currency,is_public,status,timezone)
values('de700000-0000-0000-0000-000000000002','de700000-0000-0000-0000-000000000001','de700000-0000-0000-0000-000000000001','Review regression',date_trunc('day',now())+interval '2 days',null,'CHF',true,'published','Asia/Kathmandu');
select set_config('request.jwt.claim.sub','de700000-0000-0000-0000-000000000001',true);
select configure_event_table('de700000-0000-0000-0000-000000000002',null,'VIP',4,10,true,false,120);
do $$
declare e uuid:='de700000-0000-0000-0000-000000000002'; t uuid; arrival timestamptz; o orders; legacy orders; remaining bigint; bad timestamptz; i integer;
begin
 select id into t from event_tables where event_id=e;
 select start_date+interval '15 minutes' into arrival from events where id=e;
 -- Asia/Kathmandu converts xx:15 UTC into xx:00 local.
 o:=reserve_event_order(e,'guest@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',3,'startsAt',arrival)));
 perform pg_temp.check_result((select ends_at-starts_at=interval '2 hours' from event_table_bookings where order_id=o.id),'configured occupancy');
 perform pg_temp.check_result((select table_name like '%Asia/Kathmandu' from event_table_bookings where order_id=o.id),'event-zone receipt');
 select available_seats into remaining from event_table_slot_inventory(e,arrival+interval '30 minutes');
 perform pg_temp.check_result(remaining=1,'booking holds more than half an hour');
 select available_seats into remaining from event_table_slot_inventory(e,arrival+interval '2 hours');
 perform pg_temp.check_result(remaining=4,'adjacent booking remains available');
 select available_seats into remaining from event_table_inventory(e);
 perform pg_temp.check_result(remaining=0,'legacy inventory does not advertise slotted table');
 begin
  perform reserve_event_order(e,'old@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1)));
  raise exception 'FAILED: old client mixed booking accepted';
 exception when raise_exception then if sqlerrm not like 'Please update the app%' then raise; end if; end;
 foreach bad in array array[arrival+interval '7 minutes',arrival-interval '1 second',arrival+interval '5 hours',now()-interval '1 day'] loop
  begin
   perform reserve_event_order(e,'guest@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',bad)));
   raise exception 'FAILED: invalid time accepted';
  exception when raise_exception then if sqlerrm like 'FAILED:%' then raise; end if; end;
 end loop;
 begin
  perform * from event_table_slot_inventory(e,arrival+interval '7 minutes');
  raise exception 'FAILED: inventory accepted off-grid time';
 exception when raise_exception then if sqlerrm like 'FAILED:%' then raise; end if; end;
 -- Legacy holds consume capacity in every slot, and expired slotted rows do not
 -- prevent owners reducing capacity.
 perform finish_guest_order(o.id,false,'');
 legacy:=reserve_event_order(e,'old@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1)));
 select available_seats into remaining from event_table_slot_inventory(e,arrival);
 perform pg_temp.check_result(remaining=3,'legacy occupancy honored by slotted inventory');
 perform finish_guest_order(legacy.id,false,'');
 update event_table_bookings set state='confirmed',starts_at=now()-interval '3 hours',ends_at=now()-interval '1 hour' where order_id=o.id;
 legacy:=reserve_event_order(e,'old@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',2)));
 perform pg_temp.check_result(legacy.id is not null,'legacy booking ignores ended slots');
 perform finish_guest_order(legacy.id,false,'');
 perform configure_event_table(e,t,'VIP reduced',2,10,true,false,120);
 -- Deals must exclude a table with no remaining future start time.
 update events set end_date=start_date+interval '6 hours 15 minutes' where id=e;
 for i in 0..2 loop
  perform reserve_event_order(e,'full@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',2,'startsAt',arrival+make_interval(hours=>i*2))));
 end loop;
 perform pg_temp.check_result(not exists(select 1 from jsonb_array_elements(public_deals_events()->'events') deal where deal->>'id'=e::text),'fully occupied table excluded from Deals');
 -- An event with no end date stays open for six hours, then closes.
 update events set end_date=null,start_date=now()-interval '7 hours' where id=e;
 begin
  perform reserve_event_order(e,'guest@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1)));
  raise exception 'FAILED: ended fallback window accepted';
 exception when raise_exception then if sqlerrm like 'FAILED:%' then raise; end if; end;
end $$;
select pg_temp.check_result(not has_function_privilege('anon','public.event_table_slot_inventory(uuid,timestamptz)','execute'),'slot inventory permissions retained');
select pg_temp.check_result(not has_function_privilege('authenticated','public.reserve_event_order(uuid,text,jsonb,jsonb)','execute'),'reservations remain service-only');
rollback;
