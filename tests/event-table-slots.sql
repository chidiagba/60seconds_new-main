-- Run after paid-event-tables-fixture.sql, exclusive_event_tables and event_table_time_slots migrations.
\set ON_ERROR_STOP on
begin;
insert into auth.users values ('00000000-0000-0000-0000-000000000001','owner@example.com',now());
insert into profiles(id,user_type) values ('00000000-0000-0000-0000-000000000001','business');
insert into events(id,business_id,event_name,start_date,end_date,currency)
values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','Multi-day event',date_trunc('day',now())-interval '1 day',date_trunc('day',now())+interval '7 days','CHF');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select save_event_table('10000000-0000-0000-0000-000000000001',null,'VIP',4,10,true,true);
do $$
declare
 t uuid; e uuid:='10000000-0000-0000-0000-000000000001';
 arrival timestamptz:=date_trunc('day',now())+interval '1 day 12 hours';
 ending timestamptz:=date_trunc('day',now())+interval '7 days';
 o orders; available bigint; invalid timestamptz;
begin
 select id into t from event_tables where event_id=e;
 -- Booking remains possible while an event is already in progress.
 o:=reserve_event_order(e,'buyer@example.com','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',arrival)));
 if o.total_amount<>10.4 then raise exception 'Incorrect table price'; end if;
 select available_seats into available from event_table_slot_inventory(e,arrival);
 if available<>0 then raise exception 'Held slot still available'; end if;
 -- Overlapping reservations cannot oversell a whole table.
 begin
  perform reserve_event_order(e,'other@example.com','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',arrival+interval '10 minutes')));
  raise exception 'TEST FAILED: overlapping booking accepted';
 exception when others then if sqlerrm like 'TEST FAILED:%' then raise; end if; end;
 -- Adjacent slots and the last half hour of the last event day remain bookable.
 perform reserve_event_order(e,'other@example.com','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',arrival+interval '30 minutes')));
 perform reserve_event_order(e,'other@example.com','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',ending-interval '30 minutes')));
 perform save_event_table(e,t,'VIP updated',4,10,true,true);
 -- Past, pre-event, and after-end arrivals must fail, including slots crossing the end.
 foreach invalid in array array[now()-interval '1 hour',date_trunc('day',now())-interval '2 days',ending,ending-interval '10 minutes'] loop
  begin
   perform reserve_event_order(e,'other@example.com','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',invalid)));
   raise exception 'TEST FAILED: invalid event window accepted';
  exception when others then if sqlerrm like 'TEST FAILED:%' then raise; end if; end;
 end loop;
 perform finish_guest_order(o.id,false,'');
 select available_seats into available from event_table_slot_inventory(e,arrival);
 if available<>4 then raise exception 'Released slot did not become available'; end if;
 update events set end_date=now()-interval '1 minute' where id=e;
 begin
  perform reserve_event_order(e,'other@example.com','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1,'startsAt',arrival)));
  raise exception 'TEST FAILED: ended event accepted booking';
 exception when others then if sqlerrm like 'TEST FAILED:%' then raise; end if; end;
end $$;
rollback;
