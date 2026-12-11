-- Business QR storefront: menu items, guest menu purchase, guest venue booking.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email) VALUES
  ('0000000c-0000-0000-0000-000000000001','bar@example.test'),
  ('0000000c-0000-0000-0000-000000000002','other-bar@example.test'),
  ('0000000c-0000-0000-0000-000000000003','person@example.test');
INSERT INTO public.profiles(id,email,user_type,username,business_name,currency) VALUES
  ('0000000c-0000-0000-0000-000000000001','bar@example.test','business','skybar','Sky Bar','EUR'),
  ('0000000c-0000-0000-0000-000000000002','other-bar@example.test','business','otherbar','Other Bar','EUR'),
  ('0000000c-0000-0000-0000-000000000003','person@example.test','private','person',null,'EUR');

-- Running events without an end date remain visible for the booking fallback.
INSERT INTO public.events(id,user_id,business_id,event_name,start_date,end_date,is_public,status,currency) VALUES
 ('0000000e-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001','Running event',now()-interval '1 hour',null,true,'published','EUR'),
 ('0000000e-0000-0000-0000-000000000002','0000000c-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001','Expired event',now()-interval '7 hours',null,true,'published','EUR');
DO $$ DECLARE page jsonb := public.public_business_storefront('0000000c-0000-0000-0000-000000000001'); BEGIN
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(page->'events') e WHERE e->>'name'='Running event') THEN RAISE EXCEPTION 'Running fallback event missing'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(page->'events') e WHERE e->>'name'='Expired event') THEN RAISE EXCEPTION 'Expired fallback event visible'; END IF;
END $$;

-- 1. A business adds permanent menu items (no event) through the normal app permissions.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000001',true);
INSERT INTO public.products(id,business_id,event_id,name,price,currency,type,available_quantity) VALUES
  ('0000000d-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001',null,'Mojito',10,'EUR','drink',5),
  ('0000000d-0000-0000-0000-000000000002','0000000c-0000-0000-0000-000000000001',null,'Bar T-shirt',20,'EUR','merchandise',3),
  ('0000000d-0000-0000-0000-000000000003','0000000c-0000-0000-0000-000000000001',null,'Sold out shot',4,'EUR','drink',0);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.products(business_id,event_id,name,price,currency,type,available_quantity)
    VALUES ('0000000c-0000-0000-0000-000000000002',null,'Fake',1,'EUR','drink',1);
    RAISE EXCEPTION 'TEST FAILED: created a menu item for another business';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
INSERT INTO public.venue_tables(id,venue_id,name,min_guests,max_guests,deposit_amount,currency,booking_duration_minutes)
VALUES ('0000000e-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001','VIP booth',2,6,50,'EUR',120);
RESET ROLE;
INSERT INTO public.venue_tables(id,venue_id,name,min_guests,max_guests,deposit_amount,currency)
VALUES ('0000000e-0000-0000-0000-000000000002','0000000c-0000-0000-0000-000000000002','Other booth',1,4,30,'EUR');

-- 2. The QR page shows public details and in-stock menu items only, to anyone.
SET LOCAL ROLE anon;
DO $$ DECLARE page jsonb := public.public_business_storefront('0000000c-0000-0000-0000-000000000001'); BEGIN
  IF page->'business'->>'name' <> 'Sky Bar' THEN RAISE EXCEPTION 'Business name missing: %', page; END IF;
  IF page->'business' ? 'email' THEN RAISE EXCEPTION 'Private email exposed'; END IF;
  IF jsonb_array_length(page->'menu') <> 2 THEN RAISE EXCEPTION 'Expected 2 in-stock menu items, got %', page->'menu'; END IF;
  IF public.public_business_storefront('0000000c-0000-0000-0000-000000000003') IS NOT NULL THEN
    RAISE EXCEPTION 'Non-business profile has a storefront'; END IF;
  BEGIN
    PERFORM public.reserve_menu_order('0000000c-0000-0000-0000-000000000001','a@b.test','[]');
    RAISE EXCEPTION 'TEST FAILED: anonymous caller reserved an order directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- 3. A guest buys from the menu: stock is held, and a retry with the same key reuses the order.
DO $$ DECLARE r jsonb; again jsonb; o public.orders; BEGIN
  r := public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','menu','Guest@Example.test',
    '[{"id":"0000000d-0000-0000-0000-000000000001","quantity":2},{"id":"0000000d-0000-0000-0000-000000000002","quantity":1}]',
    null,'00000000-0000-4000-8000-000000000101','OTHER','stripe_card');
  IF NOT (r->>'fresh')::boolean THEN RAISE EXCEPTION 'First attempt should be fresh'; END IF;
  SELECT * INTO o FROM public.orders WHERE id=(r->'order'->>'id')::uuid;
  IF o.total_amount <> 41.60 OR o.currency <> 'EUR' OR o.event_id IS NOT NULL OR o.user_id IS NOT NULL OR o.guest_email <> 'guest@example.test' THEN
    RAISE EXCEPTION 'Unexpected menu order: %', to_jsonb(o); END IF;
  IF (SELECT available_quantity FROM public.products WHERE id='0000000d-0000-0000-0000-000000000001') <> 3 THEN
    RAISE EXCEPTION 'Stock not held'; END IF;
  again := public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','menu','guest@example.test',
    '[{"id":"0000000d-0000-0000-0000-000000000001","quantity":2},{"id":"0000000d-0000-0000-0000-000000000002","quantity":1}]',
    null,'00000000-0000-4000-8000-000000000101','OTHER','stripe_card');
  IF (again->>'fresh')::boolean OR again->'order'->>'id' <> r->'order'->>'id' THEN RAISE EXCEPTION 'Retry created a second order'; END IF;
  BEGIN
    PERFORM public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','menu','guest@example.test',
      '[{"id":"0000000d-0000-0000-0000-000000000001","quantity":1}]',null,'00000000-0000-4000-8000-000000000101','OTHER','stripe_card');
    RAISE EXCEPTION 'TEST FAILED: same key accepted different basket';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF;
  END;
  -- Paying settles through the existing verified-payment path and issues QR receipts.
  UPDATE public.guest_checkouts SET session_id='cs_test_menu' WHERE order_id=o.id;
  PERFORM public.settle_verified_guest_payment(o.id,'stripe','cs_test_menu',41.60,'EUR','pi_test_menu');
  IF (SELECT state FROM public.guest_checkouts WHERE order_id=o.id) <> 'paid' THEN RAISE EXCEPTION 'Menu order not paid'; END IF;
  IF (SELECT count(*) FROM public.ticket_receipts WHERE order_id=o.id AND owner_id='0000000c-0000-0000-0000-000000000001'
      AND receipt_kind='product' AND qr_code_data LIKE 'PRODUCT:%') <> 2 THEN
    RAISE EXCEPTION 'Expected one QR receipt per menu line'; END IF;
  IF (SELECT sold_quantity FROM public.products WHERE id='0000000d-0000-0000-0000-000000000001') <> 2 THEN
    RAISE EXCEPTION 'Sold quantity not recorded'; END IF;
END $$;

-- 4. An abandoned menu checkout gives the stock back.
DO $$ DECLARE r jsonb; BEGIN
  r := public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','menu','late@example.test',
    '[{"id":"0000000d-0000-0000-0000-000000000002","quantity":2}]',null,'00000000-0000-4000-8000-000000000102','OTHER','stripe_card');
  IF (SELECT available_quantity FROM public.products WHERE id='0000000d-0000-0000-0000-000000000002') <> 0 THEN RAISE EXCEPTION 'Stock not held'; END IF;
  PERFORM public.finish_guest_order((r->'order'->>'id')::uuid,false,'');
  IF (SELECT available_quantity FROM public.products WHERE id='0000000d-0000-0000-0000-000000000002') <> 2 THEN RAISE EXCEPTION 'Stock not released'; END IF;
END $$;

-- 5. Menu rules: no event products, no other business's items, no sold-out items.
DO $$ BEGIN
  BEGIN
    PERFORM public.reserve_menu_order('0000000c-0000-0000-0000-000000000002','g@example.test','[{"id":"0000000d-0000-0000-0000-000000000001","quantity":1}]');
    RAISE EXCEPTION 'TEST FAILED: bought another business''s menu item';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.reserve_menu_order('0000000c-0000-0000-0000-000000000001','g@example.test','[{"id":"0000000d-0000-0000-0000-000000000003","quantity":1}]');
    RAISE EXCEPTION 'TEST FAILED: bought a sold-out item';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF; END;
END $$;

-- 6. A guest books a venue table without an account; payment confirms it.
DO $$ DECLARE r jsonb; o public.orders; arrival timestamptz := date_trunc('hour', now()) + interval '2 days 20 hours'; BEGIN
  r := public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','venue','booker@example.test','[]',
    jsonb_build_object('tableId','0000000e-0000-0000-0000-000000000001','startsAt',arrival,'partySize',4,'name','Ada Guest','note','Birthday'),
    '00000000-0000-4000-8000-000000000103','OTHER','stripe_card');
  SELECT * INTO o FROM public.orders WHERE id=(r->'order'->>'id')::uuid;
  IF o.total_amount <> 52 OR o.user_id IS NOT NULL THEN RAISE EXCEPTION 'Unexpected booking order: %', to_jsonb(o); END IF;
  IF (SELECT guest_id FROM public.table_reservations WHERE order_id=o.id) IS NOT NULL
     OR (SELECT status FROM public.table_reservations WHERE order_id=o.id) <> 'pending' THEN RAISE EXCEPTION 'Guest reservation not held'; END IF;
  -- The same table and time cannot be sold twice.
  BEGIN
    PERFORM public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','venue','second@example.test','[]',
      jsonb_build_object('tableId','0000000e-0000-0000-0000-000000000001','startsAt',arrival + interval '30 minutes','partySize',2,'name','Second'),
      '00000000-0000-4000-8000-000000000104','OTHER','stripe_card');
    RAISE EXCEPTION 'TEST FAILED: double booking accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF; END;
  UPDATE public.guest_checkouts SET session_id='cs_test_table' WHERE order_id=o.id;
  PERFORM public.settle_verified_guest_payment(o.id,'stripe','cs_test_table',52,'EUR','pi_test_table');
  IF (SELECT status FROM public.table_reservations WHERE order_id=o.id) <> 'confirmed' THEN RAISE EXCEPTION 'Paid booking not confirmed'; END IF;
END $$;

-- 7. A table can only be booked through its own business's page.
DO $$ BEGIN
  BEGIN
    PERFORM public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000001','venue','x@example.test','[]',
      jsonb_build_object('tableId','0000000e-0000-0000-0000-000000000002','startsAt',now()+interval '3 days','partySize',2,'name','X'),
      '00000000-0000-4000-8000-000000000105','OTHER','stripe_card');
    RAISE EXCEPTION 'TEST FAILED: booked another business''s table';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF; END;
END $$;

-- 8. In-app venue bookings still need a signed-in guest.
DO $$ BEGIN
  BEGIN
    PERFORM public.reserve_venue_order('0000000e-0000-0000-0000-000000000001',null,now()+interval '5 days',2,'N','n@example.test',null);
    RAISE EXCEPTION 'TEST FAILED: in-app booking without sign-in';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
