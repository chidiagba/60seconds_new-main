-- Business analytics: figures, privacy, isolation, view tracking and export.
\set ON_ERROR_STOP on
BEGIN;
-- Fixture times below are written in UTC.
SET LOCAL timezone = 'UTC';
INSERT INTO auth.users(id,email) VALUES
  ('a1000000-0000-0000-0000-000000000001','club@example.test'),
  ('a1000000-0000-0000-0000-000000000002','rival@example.test'),
  ('a1000000-0000-0000-0000-000000000003','member@example.test'),
  ('a1000000-0000-0000-0000-000000000004','private@example.test');
INSERT INTO public.profiles(id,email,user_type,username,full_name,location_city,country) VALUES
  ('a1000000-0000-0000-0000-000000000001','club@example.test','business','club','Club Lagos',null,null),
  ('a1000000-0000-0000-0000-000000000002','rival@example.test','business','rival','Rival Bar',null,null),
  ('a1000000-0000-0000-0000-000000000003','member@example.test','private','ada','Ada Obi','lagos','Nigeria'),
  ('a1000000-0000-0000-0000-000000000004','private@example.test','private','priv','Private Person',null,null);

-- Fixtures are written directly, bypassing payment safeguards that need real provider evidence.
SET LOCAL session_replication_role = replica;
INSERT INTO public.events(id,user_id,business_id,event_name,start_date,end_date,currency,is_public,status)
VALUES ('a1000000-0000-0000-0000-0000000000e1','a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',
        'Afrobeats Night', now() - interval '3 days', now() - interval '2 days 18 hours','NGN',true,'published');
INSERT INTO public.products(id,event_id,business_id,name,price,currency,type,available_quantity,sold_quantity) VALUES
  ('a1000000-0000-0000-0000-0000000000f1','a1000000-0000-0000-0000-0000000000e1','a1000000-0000-0000-0000-000000000001','Early bird',10000,'NGN','ticket',6,4),
  ('a1000000-0000-0000-0000-0000000000f2','a1000000-0000-0000-0000-0000000000e1','a1000000-0000-0000-0000-000000000001','Chapman',2500,'NGN','drink',50,3);
-- Orders in the current 7-day period (created at 21:30 Lagos time = 20:30 UTC):
--   member: 2 tickets (20,800) ; guest: 3 drinks (7,800) ; guest refunded (5,200) ; EUR merch 20.80
-- and one member order in the previous period (10,400), plus a rival's order.
INSERT INTO public.orders(id,order_number,business_id,event_id,user_id,guest_email,items,subtotal,total_amount,currency,status,payment_status,created_at,discount_amount) VALUES
  ('a1000000-0000-0000-0000-0000000000a1','A-1','a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-0000000000e1','a1000000-0000-0000-0000-000000000003',null,
   '[{"product_id":"a1000000-0000-0000-0000-0000000000f1","name":"Early bird","type":"ticket","quantity":2,"price":10400}]',20800,20800,'NGN','completed','paid',date_trunc('day',now()) - interval '2 days' + interval '20 hours 30 minutes',0),
  ('a1000000-0000-0000-0000-0000000000a2','A-2','a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-0000000000e1',null,'Guest.One@Example.com',
   '[{"product_id":"a1000000-0000-0000-0000-0000000000f2","name":"Chapman","type":"drink","quantity":3,"price":2600}]',7800,7800,'NGN','completed','paid',date_trunc('day',now()) - interval '2 days' + interval '20 hours 30 minutes',500),
  ('a1000000-0000-0000-0000-0000000000a3','A-3','a1000000-0000-0000-0000-000000000001',null,null,'refund@example.com',
   '[{"name":"VIP booth · 2026-12-05 22:00 Africa/Lagos — whole table","type":"table","quantity":1,"price":5200}]',5200,5200,'NGN','refunded','refunded',now() - interval '1 day',0),
  ('a1000000-0000-0000-0000-0000000000a4','A-4','a1000000-0000-0000-0000-000000000001',null,null,'eu@example.com',
   '[{"name":"T-shirt","type":"merchandise","quantity":1,"price":20.8}]',20.8,20.8,'EUR','completed','paid',now() - interval '1 day',0),
  ('a1000000-0000-0000-0000-0000000000a5','A-5','a1000000-0000-0000-0000-000000000001',null,'a1000000-0000-0000-0000-000000000003',null,
   '[{"name":"Early bird","type":"ticket","quantity":1,"price":10400}]',10400,10400,'NGN','completed','paid',now() - interval '10 days',0),
  ('a1000000-0000-0000-0000-0000000000a6','B-1','a1000000-0000-0000-0000-000000000002',null,null,'other@example.com',
   '[{"name":"Rival drink","type":"drink","quantity":1,"price":999}]',999,999,'NGN','completed','paid',now() - interval '1 day',0);
INSERT INTO public.ticket_receipts(order_id,order_number,owner_id,event_id,ticket_title,unit_price,total_price,quantity,qr_code_data,receipt_kind,event_start_date,redeemed_at,currency) VALUES
  ('a1000000-0000-0000-0000-0000000000a1','A-1','a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-0000000000e1','Early bird',10400,10400,1,'TICKET:t1','ticket',now() - interval '3 days',now() - interval '3 days','NGN'),
  ('a1000000-0000-0000-0000-0000000000a1','A-1','a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-0000000000e1','Early bird',10400,10400,1,'TICKET:t2','ticket',now() - interval '3 days',null,'NGN');
SET LOCAL session_replication_role = origin;

-- Views: anonymous app/web visitors. Repeat views the same day count once; the owner's own views don't count.
SET LOCAL ROLE anon;
SELECT public.record_content_view('event','a1000000-0000-0000-0000-0000000000e1','11111111-1111-4111-8111-111111111111','web');
SELECT public.record_content_view('event','a1000000-0000-0000-0000-0000000000e1','11111111-1111-4111-8111-111111111111','web');
SELECT public.record_content_view('event','a1000000-0000-0000-0000-0000000000e1','22222222-2222-4222-8222-222222222222','app');
SELECT public.record_content_view('event','a1000000-0000-0000-0000-0000000000e1','not-a-key','app');
SELECT public.record_content_view('storefront','a1000000-0000-0000-0000-000000000004','33333333-3333-4333-8333-333333333333','web');
DO $$ BEGIN
  BEGIN
    PERFORM public.business_analytics(now() - interval '7 days', now(), 'Africa/Lagos');
    RAISE EXCEPTION 'TEST FAILED: anonymous caller read analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM count(*) FROM public.content_views;
    RAISE EXCEPTION 'TEST FAILED: anonymous caller read raw views';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000001',true);
SELECT public.record_content_view('event','a1000000-0000-0000-0000-0000000000e1','44444444-4444-4444-8444-444444444444','app');

-- The business's report for the last 7 days, in Lagos time.
DO $$ DECLARE r jsonb := public.business_analytics(now() - interval '7 days', now(), 'Africa/Lagos'); ngn jsonb; eur jsonb; BEGIN
  SELECT x INTO ngn FROM jsonb_array_elements(r->'money') x WHERE x->>'currency'='NGN';
  SELECT x INTO eur FROM jsonb_array_elements(r->'money') x WHERE x->>'currency'='EUR';
  -- Money: gross includes the refunded order; net and fees follow the wallet rule (total / 1.04).
  IF (ngn->>'gross')::numeric <> 33800 OR (ngn->>'orders')::int <> 3 OR (ngn->>'refunds')::numeric <> 5200 OR (ngn->>'refundCount')::int <> 1 THEN
    RAISE EXCEPTION 'NGN totals wrong: %', ngn; END IF;
  IF (ngn->>'net')::numeric <> 27500 OR (ngn->>'fees')::numeric <> 1100 OR (ngn->>'discounts')::numeric <> 500 THEN
    RAISE EXCEPTION 'NGN net/fees/discounts wrong: %', ngn; END IF;
  IF (ngn->>'previousGross')::numeric <> 10400 OR (ngn->>'previousOrders')::int <> 1 OR (ngn->>'itemsSold')::numeric <> 6 THEN
    RAISE EXCEPTION 'NGN comparison wrong: %', ngn; END IF;
  IF (eur->>'gross')::numeric <> 20.8 OR (eur->>'net')::numeric <> 20 THEN RAISE EXCEPTION 'EUR wrong: %', eur; END IF;
  IF r::text LIKE '%Rival%' OR (r->'money')::text LIKE '%999%' THEN RAISE EXCEPTION 'Another business''s sales leaked: %', r; END IF;

  -- Products: tickets first by revenue; refunded table line excluded; table names grouped without the booked time.
  IF r->'products'->0->>'name' <> 'Early bird' OR (r->'products'->0->>'quantity')::numeric <> 2 OR (r->'products'->0->>'revenue')::numeric <> 20800 THEN
    RAISE EXCEPTION 'Top product wrong: %', r->'products'; END IF;
  IF r->'products' @> '[{"type":"table"}]' THEN RAISE EXCEPTION 'Refunded table counted as a sale'; END IF;
  IF NOT r->'categories' @> '[{"type":"drink","quantity":3}]' THEN RAISE EXCEPTION 'Categories wrong: %', r->'categories'; END IF;

  -- Customers: the member bought before (returning); two guests are new.
  IF (r->'customers'->>'total')::int <> 3 OR (r->'customers'->>'returning')::int <> 1 OR (r->'customers'->>'new')::int <> 2
     OR (r->'customers'->>'members')::int <> 1 OR (r->'customers'->>'guests')::int <> 2 OR (r->'customers'->>'previousTotal')::int <> 1 THEN
    RAISE EXCEPTION 'Customers wrong: %', r->'customers'; END IF;
  -- Guests appear only with a masked email; members by name.
  IF NOT r->'topCustomers' @> '[{"name":"Ada Obi","member":true}]' OR NOT r->'topCustomers' @> '[{"name":"g***@example.com","member":false}]' THEN
    RAISE EXCEPTION 'Top customers wrong: %', r->'topCustomers'; END IF;
  IF r::text ILIKE '%guest.one@%' THEN RAISE EXCEPTION 'Full guest email exposed'; END IF;
  IF NOT r->'places'->'cities' @> '[{"name":"Lagos","customers":1}]' THEN RAISE EXCEPTION 'Cities wrong: %', r->'places'; END IF;

  -- Busiest time: both paid NGN orders at 21:00-22:00 Lagos time.
  IF NOT r->'heatmap' @> '[{"hour":21,"orders":2}]' THEN RAISE EXCEPTION 'Heatmap not in Lagos time: %', r->'heatmap'; END IF;

  -- Attendance and the event report.
  IF r->'attendance'->'tickets' <> '{"issued":2,"scanned":1}'::jsonb THEN RAISE EXCEPTION 'Ticket scans wrong: %', r->'attendance'; END IF;
  IF (r->'events'->0->>'ticketsSold')::int <> 4 OR (r->'events'->0->>'ticketsAvailable')::int <> 10
     OR (r->'events'->0->>'views')::int <> 2 OR (r->'events'->0->>'revenue')::numeric <> 28600 THEN
    RAISE EXCEPTION 'Event report wrong: %', r->'events'; END IF;

  -- Views: 2 unique visitors on the event page; the invalid key, the owner and the private profile's "storefront" are ignored.
  IF (r->'views'->>'total')::int <> 2 OR (r->'views'->>'uniqueViewers')::int <> 2 OR (r->'views'->'bySource'->>'web')::int <> 1 THEN
    RAISE EXCEPTION 'Views wrong: %', r->'views'; END IF;
END $$;

-- The CSV export: one row per line, masked guests, the wallet's net amount.
DO $$ DECLARE n int; guest text; net numeric; BEGIN
  SELECT count(*), max(buyer) FILTER (WHERE buyer_type = 'guest' AND item = 'Chapman'), max(order_net) FILTER (WHERE order_number = 'A-1')
    INTO n, guest, net FROM public.business_sales_export(now() - interval '7 days', now(), 'Africa/Lagos');
  IF n <> 4 OR guest <> 'g***@example.com' OR net <> 20000 THEN RAISE EXCEPTION 'Export wrong: % % %', n, guest, net; END IF;
END $$;

-- Another business sees only its own sale; a private account and bad periods are refused.
SELECT set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000002',true);
DO $$ DECLARE r jsonb := public.business_analytics(now() - interval '7 days', now(), 'Mars/Olympus'); BEGIN
  IF jsonb_array_length(r->'money') <> 1 OR (r->'money'->0->>'gross')::numeric <> 999 OR r->'period'->>'timezone' <> 'UTC' THEN
    RAISE EXCEPTION 'Rival report wrong: %', r; END IF;
  BEGIN
    PERFORM public.business_analytics(now() - interval '2 years', now(), 'UTC');
    RAISE EXCEPTION 'TEST FAILED: period over 13 months accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000004',true);
DO $$ BEGIN
  BEGIN
    PERFORM public.business_analytics(now() - interval '7 days', now(), 'UTC');
    RAISE EXCEPTION 'TEST FAILED: private account read analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
