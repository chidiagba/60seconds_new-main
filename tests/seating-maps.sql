-- Shared seating maps, section prices per event, seat selection through checkout, seats on tickets.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';
INSERT INTO auth.users(id,email) VALUES
  ('00000040-0000-0000-0000-000000000001','stadium@example.test'),
  ('00000040-0000-0000-0000-000000000002','promoter@example.test'),
  ('00000040-0000-0000-0000-000000000003','fan@example.test');
INSERT INTO public.profiles(id,email,user_type,business_name) VALUES
  ('00000040-0000-0000-0000-000000000001','stadium@example.test','business','Eko Venues'),
  ('00000040-0000-0000-0000-000000000002','promoter@example.test','business','Afro Nation Promotions'),
  ('00000040-0000-0000-0000-000000000003','fan@example.test','private',null);
INSERT INTO public.events(id,user_id,business_id,event_name,start_date,end_date,location_name,location_city,currency,is_public,status,timezone) VALUES
  ('00000041-0000-0000-0000-000000000001','00000040-0000-0000-0000-000000000002','00000040-0000-0000-0000-000000000002',
   'Afrobeats Live',now() + interval '10 days',now() + interval '10 days 5 hours','Eko Convention Centre','Lagos','NGN',true,'published','Africa/Lagos');

INSERT INTO public.wallets(user_id,currency,is_active) VALUES ('00000040-0000-0000-0000-000000000002','NGN',true)
  ON CONFLICT (user_id) DO UPDATE SET currency='NGN';

SET LOCAL ROLE authenticated;
-- 1. The venue uploads its plan; a private fan cannot add maps.
SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.seating_maps(created_by,name,venue_name,image_path) VALUES ('00000040-0000-0000-0000-000000000003','X','Y','00000040-0000-0000-0000-000000000003/x.jpg');
    RAISE EXCEPTION 'TEST FAILED: fan created a map';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000001',true);
INSERT INTO public.seating_maps(id,created_by,name,venue_name,address,city,country_code,image_path) VALUES
  ('00000042-0000-0000-0000-000000000001','00000040-0000-0000-0000-000000000001','Main Hall · theatre layout','Eko Convention Centre',
   'Plot 1415 Adetokunbo Ademola St, Victoria Island','Lagos','NG','00000040-0000-0000-0000-000000000001/eko.jpg');
INSERT INTO public.seating_map_sections(id,map_id,key,name,kind,x,y,w,h,rows,seats_per_row,removed_seats,capacity,sort_order) VALUES
  ('00000043-0000-0000-0000-000000000001','00000042-0000-0000-0000-000000000001','VIP','VIP front rows','seated',50,30,40,12,2,3,'{VIP:B:3}',null,0),
  ('00000043-0000-0000-0000-000000000002','00000042-0000-0000-0000-000000000001','FLOOR','Standing floor','standing',50,60,60,20,null,null,'{}',3,1),
  ('00000043-0000-0000-0000-000000000003','00000042-0000-0000-0000-000000000001','BAL','Balcony','seated',50,85,80,10,28,10,'{}',null,2);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.search_seating_maps('eko', null)) <> 1 THEN RAISE EXCEPTION 'Own draft not listed for its creator'; END IF;
END $$;

-- A draft is not visible to other organisers and cannot be used for events.
SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000002',true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.search_seating_maps('eko', null)) THEN RAISE EXCEPTION 'Draft leaked'; END IF;
  BEGIN
    PERFORM public.configure_event_seating('00000041-0000-0000-0000-000000000001','00000042-0000-0000-0000-000000000001','[]');
    RAISE EXCEPTION 'TEST FAILED: used a draft';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM public.publish_seating_map('00000042-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'TEST FAILED: published someone else''s map';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000001',true);
SELECT public.publish_seating_map('00000042-0000-0000-0000-000000000001');
DO $$ DECLARE n integer; BEGIN
  -- Published plans are fixed: events rely on their seats.
  UPDATE public.seating_map_sections SET rows = 50 WHERE map_id = '00000042-0000-0000-0000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'Published sections changed'; END IF;
END $$;

-- 2. Another organiser finds it by the event's venue and city, and uses it.
SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000002',true);
DO $$ DECLARE r record; seating jsonb; BEGIN
  SELECT * INTO r FROM public.search_seating_maps('Eko Convention Centre', 'Lagos');
  IF r.id IS DISTINCT FROM '00000042-0000-0000-0000-000000000001'::uuid OR r.capacity <> 5 + 3 + 280 OR r.sections <> 3 OR r.mine THEN
    RAISE EXCEPTION 'Search wrong: %', row_to_json(r); END IF;
  IF EXISTS (SELECT 1 FROM public.search_seating_maps('wembley', null)) THEN RAISE EXCEPTION 'Unrelated search matched'; END IF;
  BEGIN
    PERFORM public.configure_event_seating('00000041-0000-0000-0000-000000000001','00000042-0000-0000-0000-000000000001',
      '[{"sectionId":"00000043-0000-0000-0000-000000000001","price":0}]');
    RAISE EXCEPTION 'TEST FAILED: free section';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  seating := public.configure_event_seating('00000041-0000-0000-0000-000000000001','00000042-0000-0000-0000-000000000001','[
    {"sectionId":"00000043-0000-0000-0000-000000000001","price":50000,"onSale":true},
    {"sectionId":"00000043-0000-0000-0000-000000000002","price":10000,"onSale":true},
    {"sectionId":"00000043-0000-0000-0000-000000000003","price":15000,"onSale":true}]');
  IF jsonb_array_length(seating->'sections') <> 3 OR (seating->'sections'->0->>'available')::int <> 5 OR (seating->'sections'->1->>'available')::int <> 3 THEN
    RAISE EXCEPTION 'Seating wrong: %', seating; END IF;
  IF (SELECT x.events_using FROM public.search_seating_maps('eko', null) x) <> 1 THEN RAISE EXCEPTION 'Use count wrong'; END IF;
END $$;
-- The fan cannot configure seating for someone else's event.
SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  BEGIN
    PERFORM public.configure_event_seating('00000041-0000-0000-0000-000000000001','00000042-0000-0000-0000-000000000001','[]');
    RAISE EXCEPTION 'TEST FAILED: fan configured seating';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT jsonb_array_length(public.event_seating('00000041-0000-0000-0000-000000000001')->'sections')) <> 3 THEN RAISE EXCEPTION 'Buyers cannot see the plan'; END IF;
END $$;
RESET ROLE;

-- 3. Checkout with chosen seats (what the event page sends), as the payment server does.
CREATE FUNCTION pg_temp.product(section uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT product_id FROM public.event_seat_sections WHERE section_id = section $$;
CREATE FUNCTION pg_temp.pay(o public.orders) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.guest_checkouts SET session_id = 'cs_' || o.id WHERE order_id = o.id;
  PERFORM public.settle_verified_guest_payment(o.id, 'stripe', 'cs_' || o.id, o.total_amount, o.currency, 'pi_' || o.id);
END $$;
DO $$ DECLARE o public.orders; vip uuid := pg_temp.product('00000043-0000-0000-0000-000000000001'); floor_ uuid := pg_temp.product('00000043-0000-0000-0000-000000000002'); BEGIN
  o := public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'fan@example.test',
    jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 2, 'seats', jsonb_build_array('VIP:A:2', 'VIP:B:1')),
                      jsonb_build_object('id', floor_, 'quantity', 1)), '[]');
  IF (SELECT array_agg(seat_key ORDER BY seat_key) FROM public.event_seat_holds WHERE order_id = o.id) <> ARRAY['VIP:A:2','VIP:B:1'] THEN RAISE EXCEPTION 'Seats not held'; END IF;
  IF (SELECT public.event_section_taken_seats('00000041-0000-0000-0000-000000000001','00000043-0000-0000-0000-000000000001')) <> ARRAY['VIP:A:2','VIP:B:1'] THEN
    RAISE EXCEPTION 'Taken seats not shown'; END IF;
  IF (o.total_amount) <> (52000 * 2 + 10400) THEN RAISE EXCEPTION 'Total wrong: %', o.total_amount; END IF;

  -- The same seat in another checkout is refused, and nothing of that checkout is kept.
  BEGIN
    PERFORM public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'other@example.test',
      jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 1, 'seats', jsonb_build_array('VIP:A:2'))), '[]');
    RAISE EXCEPTION 'TEST FAILED: double-sold seat';
  EXCEPTION WHEN raise_exception THEN
    IF sqlerrm <> 'Row A · Seat 2 in VIP front rows was just taken. Please choose another seat' THEN RAISE; END IF;
  END;
  IF (SELECT available_quantity FROM public.products WHERE id = vip) <> 3 THEN RAISE EXCEPTION 'Stock of refused checkout kept'; END IF;
  -- Removed seats, made-up seats and the wrong count are refused.
  BEGIN
    PERFORM public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'other@example.test',
      jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 1, 'seats', jsonb_build_array('VIP:B:3'))), '[]');
    RAISE EXCEPTION 'TEST FAILED: removed seat sold';
  EXCEPTION WHEN raise_exception THEN IF sqlerrm NOT LIKE 'Seat VIP:B:3 is not on the plan' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'other@example.test',
      jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 1, 'seats', jsonb_build_array('VIP:Z:1'))), '[]');
    RAISE EXCEPTION 'TEST FAILED: made-up seat sold';
  EXCEPTION WHEN raise_exception THEN IF sqlerrm NOT LIKE 'Seat VIP:Z:1 is not on the plan' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'other@example.test',
      jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 2, 'seats', jsonb_build_array('VIP:A:1'))), '[]');
    RAISE EXCEPTION 'TEST FAILED: seat count mismatch';
  EXCEPTION WHEN raise_exception THEN IF sqlerrm <> 'Choose 2 seat(s) in VIP front rows' THEN RAISE; END IF; END;

  -- 4. Payment issues one QR ticket per seat, with the seat written on it.
  PERFORM pg_temp.pay(o);
  IF (SELECT string_agg(seat_label, ' | ' ORDER BY seat_label) FROM public.ticket_receipts WHERE order_id = o.id)
     <> 'Standing floor · Standing | VIP front rows · Row A · Seat 2 | VIP front rows · Row B · Seat 1' THEN
    RAISE EXCEPTION 'Seat labels wrong: %', (SELECT string_agg(coalesce(seat_label, '∅'), ' | ') FROM public.ticket_receipts WHERE order_id = o.id); END IF;
  IF (SELECT count(*) FROM public.ticket_receipts WHERE order_id = o.id AND ticket_title LIKE 'VIP front rows · Row _ · Seat _') <> 2 THEN RAISE EXCEPTION 'Seat not on ticket title'; END IF;
  IF (SELECT count(*) FROM public.event_seat_holds WHERE order_id = o.id AND state = 'confirmed' AND receipt_id IS NOT NULL) <> 2 THEN RAISE EXCEPTION 'Holds not confirmed'; END IF;
END $$;

-- 5. No seats chosen (an older app, or the in-app cart): best available seats, row by row.
DO $$ DECLARE o public.orders; vip uuid := pg_temp.product('00000043-0000-0000-0000-000000000001'); BEGIN
  o := public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'late@example.test',
    jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 2)), '[]');
  IF (SELECT array_agg(seat_key ORDER BY seat_key) FROM public.event_seat_holds WHERE order_id = o.id) <> ARRAY['VIP:A:1','VIP:A:3'] THEN
    RAISE EXCEPTION 'Best available wrong: %', (SELECT array_agg(seat_key) FROM public.event_seat_holds WHERE order_id = o.id); END IF;
  -- VIP now has one seat left (B:2); the abandoned checkout gives its seats back.
  UPDATE public.guest_checkouts SET session_id = 'cs_gone' WHERE order_id = o.id;
  PERFORM public.finish_guest_order(o.id, false, 'cs_gone');
  IF EXISTS (SELECT 1 FROM public.event_seat_holds WHERE order_id = o.id AND state <> 'released') THEN RAISE EXCEPTION 'Abandoned seats not released'; END IF;
  IF (SELECT available_quantity FROM public.products WHERE id = vip) <> 3 THEN RAISE EXCEPTION 'Stock not returned'; END IF;
  -- The released seat can be bought again.
  o := public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'again@example.test',
    jsonb_build_array(jsonb_build_object('id', vip, 'quantity', 1, 'seats', jsonb_build_array('VIP:A:1'))), '[]');
  PERFORM pg_temp.pay(o);
END $$;

-- 5b. A ticket issued without any held seat (the in-app cart path) still gets a free seat.
DO $$ DECLARE o public.orders; bal uuid := pg_temp.product('00000043-0000-0000-0000-000000000003'); BEGIN
  o := public.reserve_event_order('00000041-0000-0000-0000-000000000001', 'cart@example.test',
    jsonb_build_array(jsonb_build_object('id', bal, 'quantity', 2)), '[]');
  DELETE FROM public.event_seat_holds WHERE order_id = o.id;
  PERFORM pg_temp.pay(o);
  IF (SELECT string_agg(seat_label, ' | ' ORDER BY seat_label) FROM public.ticket_receipts WHERE order_id = o.id)
     <> 'Balcony · Row A · Seat 1 | Balcony · Row A · Seat 2' THEN
    RAISE EXCEPTION 'Fallback seats wrong: %', (SELECT string_agg(coalesce(seat_label, '∅'), ' | ') FROM public.ticket_receipts WHERE order_id = o.id); END IF;
END $$;

-- 6. A refund frees the seat; stock can never exceed the seats of the section.
DO $$ DECLARE vip uuid := pg_temp.product('00000043-0000-0000-0000-000000000001'); paid uuid; BEGIN
  SELECT order_id INTO paid FROM public.event_seat_holds WHERE seat_key = 'VIP:A:1' AND state = 'confirmed';
  -- Refunds are made by the payment tools; only the status change matters here.
  ALTER TABLE public.orders DISABLE TRIGGER guard_verified_order_transition;
  UPDATE public.orders SET payment_status = 'refunded' WHERE id = paid;
  ALTER TABLE public.orders ENABLE TRIGGER guard_verified_order_transition;
  IF EXISTS (SELECT 1 FROM public.event_seat_holds WHERE order_id = paid AND state <> 'released') THEN RAISE EXCEPTION 'Refunded seat kept'; END IF;
  UPDATE public.products SET available_quantity = 999 WHERE id = vip;
  IF (SELECT available_quantity + sold_quantity FROM public.products WHERE id = vip) <> 5 THEN
    RAISE EXCEPTION 'Stock above seat count: %', (SELECT row(available_quantity, sold_quantity) FROM public.products WHERE id = vip); END IF;
END $$;

-- 7. Once seats are sold, the event keeps its plan; anyone can copy a published plan to adapt it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000040-0000-0000-0000-000000000002',true);
DO $$ DECLARE copy public.seating_maps; BEGIN
  BEGIN
    PERFORM public.clear_event_seating('00000041-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'TEST FAILED: cleared a plan with sold seats';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  copy := public.copy_seating_map('00000042-0000-0000-0000-000000000001', 'Main Hall · concert layout');
  IF copy.status <> 'draft' OR copy.created_by <> '00000040-0000-0000-0000-000000000002' THEN RAISE EXCEPTION 'Copy wrong'; END IF;
  IF (SELECT count(*) FROM public.seating_map_sections WHERE map_id = copy.id) <> 3 THEN RAISE EXCEPTION 'Sections not copied'; END IF;
  UPDATE public.seating_map_sections SET rows = 30 WHERE map_id = copy.id AND key = 'BAL';
  IF NOT FOUND THEN RAISE EXCEPTION 'Copy not editable'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
