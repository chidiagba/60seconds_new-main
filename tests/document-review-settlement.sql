\set ON_ERROR_STOP on
begin;
create function pg_temp.check_result(ok boolean,label text) returns void language plpgsql as $$ begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
insert into auth.users(id,email) values('de720000-0000-0000-0000-000000000001','settlement-review@example.test');
insert into profiles(id,email,user_type,country_code,currency) values('de720000-0000-0000-0000-000000000001','settlement-review@example.test','business','CH','CHF');
insert into events(id,user_id,business_id,event_name,start_date,end_date,currency,is_public,status)
values('de720000-0000-0000-0000-000000000002','de720000-0000-0000-0000-000000000001','de720000-0000-0000-0000-000000000001','Settlement review',now()+interval '1 day',now()+interval '3 days','CHF',true,'published');
insert into event_tables(id,event_id,name,seats,seat_price) values('de720000-0000-0000-0000-000000000003','de720000-0000-0000-0000-000000000002','VIP',10,10);
insert into venue_tables(id,venue_id,name,deposit_amount,currency,requires_approval)
values('de720000-0000-0000-0000-000000000004','de720000-0000-0000-0000-000000000001','Venue table',10,'CHF',false);
do $$
declare e uuid:='de720000-0000-0000-0000-000000000002'; t uuid:='de720000-0000-0000-0000-000000000003'; owner_id uuid:='de720000-0000-0000-0000-000000000001'; o orders; booking table_reservations; before_balance numeric;
begin
 select balance into before_balance from wallets where user_id=owner_id;
 o:=reserve_event_order(e,'buyer@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1)));
 update guest_checkouts set stripe_destination='acct_test' where order_id=o.id;
 perform settle_verified_guest_payment(o.id,'stripe','cs_direct',10.4,'CHF','pi_direct');
 perform settle_verified_guest_payment(o.id,'stripe','cs_direct',10.4,'CHF','pi_direct');
 perform pg_temp.check_result((select balance=before_balance from wallets where user_id=owner_id),'destination charge does not create withdrawable credit');
 perform pg_temp.check_result((select payment_status='paid' from orders where id=o.id),'destination charge still fulfills order');
 o:=reserve_event_order(e,'buyer@example.test','[]',jsonb_build_array(jsonb_build_object('id',t,'quantity',1)));
 perform settle_verified_guest_payment(o.id,'stripe','cs_platform',10.4,'CHF','pi_platform');
 perform settle_verified_guest_payment(o.id,'stripe','cs_platform',10.4,'CHF','pi_platform');
 perform pg_temp.check_result((select balance=before_balance+10 from wallets where user_id=owner_id),'platform charge creates exactly one wallet credit');
 o:=reserve_venue_order('de720000-0000-0000-0000-000000000004',owner_id,date_trunc('day',now())+interval '2 days 12 hours',2,'Guest','buyer@example.test',null);
 perform settle_verified_guest_payment(o.id,'stripe','cs_venue',10.4,'CHF','pi_venue');
 select * into booking from table_reservations r where r.order_id=o.id;
 perform set_config('request.jwt.claim.sub','de720000-0000-0000-0000-000000000099',true);
 begin
  perform * from redeem_venue_table_booking('RESERVATION:'||booking.id);
  raise exception 'FAILED: different business checked in reservation';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform * from redeem_venue_table_booking('RESERVATION:'||booking.id);
 perform pg_temp.check_result((select checked_in_at is not null from table_reservations where id=booking.id),'venue QR checked in');
 begin
  perform * from redeem_venue_table_booking('RESERVATION:'||booking.id);
  raise exception 'FAILED: repeated check-in accepted';
 exception when raise_exception then if sqlerrm like 'FAILED:%' then raise; end if; end;
end $$;
rollback;
