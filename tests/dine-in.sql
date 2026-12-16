-- Dine-in tabs: sit down, order in rounds, the venue accepts, pay the bill with a tip at the end.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';
INSERT INTO auth.users(id,email) VALUES
  ('000000a0-0000-0000-0000-000000000001','grill@example.test'),
  ('000000a0-0000-0000-0000-000000000002','rival@example.test');
INSERT INTO public.profiles(id,email,user_type,business_name,country_code) VALUES
  ('000000a0-0000-0000-0000-000000000001','grill@example.test','business','Suya Grill','NG'),
  ('000000a0-0000-0000-0000-000000000002','rival@example.test','business','Rival','NG');
INSERT INTO public.venue_tables(id,venue_id,name,max_guests) VALUES
  ('000000a1-0000-0000-0000-000000000001','000000a0-0000-0000-0000-000000000001','Table 5',6),
  ('000000a1-0000-0000-0000-000000000002','000000a0-0000-0000-0000-000000000001','Table 6',4);
INSERT INTO public.products(id,business_id,name,price,type,available_quantity,is_active) VALUES
  ('000000a2-0000-0000-0000-000000000001','000000a0-0000-0000-0000-000000000001','Suya platter',5000,'food',10,true),
  ('000000a2-0000-0000-0000-000000000002','000000a0-0000-0000-0000-000000000001','Chapman',2500,'drink',100,true),
  ('000000a2-0000-0000-0000-000000000003','000000a0-0000-0000-0000-000000000002','Rival beer',1000,'drink',5,true);
CREATE TEMP TABLE ctx (k text primary key, v text);
GRANT ALL ON ctx TO anon, authenticated;

-- 1. Not switched on yet: nothing can be ordered.
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF (public.dine_table('000000a1-0000-0000-0000-000000000001')->>'enabled')::boolean THEN RAISE EXCEPTION 'Enabled by default'; END IF;
  BEGIN
    PERFORM public.dine_open_tab('000000a1-0000-0000-0000-000000000001','Ada',2);
    RAISE EXCEPTION 'TEST FAILED: opened a tab while switched off';
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','000000a0-0000-0000-0000-000000000001',true);
INSERT INTO public.dine_settings(business_id,enabled) VALUES ('000000a0-0000-0000-0000-000000000001',true);
RESET ROLE;

-- 2. A guest scans Table 5, opens a tab and orders before the venue has accepted it.
SET LOCAL ROLE anon;
DO $$ DECLARE r jsonb; BEGIN
  r := public.dine_open_tab('000000a1-0000-0000-0000-000000000001','Ada',3);
  INSERT INTO ctx VALUES ('tab', r->>'tabId'), ('token', r->>'token'), ('code', r->'tab'->>'joinCode');
  IF r->'tab'->>'status' <> 'requested' OR r->'tab'->'table'->>'name' <> 'Table 5' OR r->'tab'->>'currency' <> 'NGN' THEN RAISE EXCEPTION 'Open wrong: %', r; END IF;
  r := public.dine_order((SELECT v FROM ctx WHERE k='tab')::uuid, (SELECT v FROM ctx WHERE k='token'),
    '[{"id":"000000a2-0000-0000-0000-000000000001","quantity":2,"note":"extra pepper"},{"id":"000000a2-0000-0000-0000-000000000002","quantity":3}]');
  IF (SELECT count(*) FROM jsonb_array_elements(r->'items') x WHERE x->>'status' = 'pending') <> 2 THEN RAISE EXCEPTION 'Items should wait for acceptance'; END IF;
  -- 2×5200 + 3×2600 (prices include the 4% fee)
  IF (r->>'total')::numeric <> 18200 THEN RAISE EXCEPTION 'Total wrong: %', r->>'total'; END IF;
  -- Another phone cannot open a second tab, nor read or order on this one without joining.
  BEGIN
    PERFORM public.dine_open_tab('000000a1-0000-0000-0000-000000000001','Mallory',1);
    RAISE EXCEPTION 'TEST FAILED: second tab at the same table';
  EXCEPTION WHEN raise_exception THEN IF sqlerrm NOT LIKE 'This table already has a tab%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.dine_tab((SELECT v FROM ctx WHERE k='tab')::uuid, 'guessed-token');
    RAISE EXCEPTION 'TEST FAILED: read a tab without its token';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Another venue's product cannot be ordered here.
  BEGIN
    PERFORM public.dine_order((SELECT v FROM ctx WHERE k='tab')::uuid, (SELECT v FROM ctx WHERE k='token'), '[{"id":"000000a2-0000-0000-0000-000000000003","quantity":1}]');
    RAISE EXCEPTION 'TEST FAILED: ordered another venue''s product';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  -- A wrong join code is counted; the right one gives the friend their own access.
  r := public.dine_join_tab('000000a1-0000-0000-0000-000000000001', '000000');
  IF (SELECT v FROM ctx WHERE k='code') <> '000000' AND r->>'error' IS NULL THEN RAISE EXCEPTION 'Wrong code accepted'; END IF;
  r := public.dine_join_tab('000000a1-0000-0000-0000-000000000001', (SELECT v FROM ctx WHERE k='code'));
  INSERT INTO ctx VALUES ('friend', r->>'token');
  IF r->>'tabId' <> (SELECT v FROM ctx WHERE k='tab') THEN RAISE EXCEPTION 'Join failed: %', r; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT available_quantity FROM public.products WHERE id='000000a2-0000-0000-0000-000000000001') <> 8 THEN RAISE EXCEPTION 'Stock not taken'; END IF;
  IF EXISTS (SELECT 1 FROM public.dine_tabs WHERE token_hashes::text LIKE '%' || (SELECT v FROM ctx WHERE k='token') || '%') THEN RAISE EXCEPTION 'Token stored in clear'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.push_outbox WHERE user_id='000000a0-0000-0000-0000-000000000001' AND title='Table 5: new guests') THEN RAISE EXCEPTION 'Venue not told about new guests'; END IF;
END $$;

-- 3. Staff: another venue cannot see or touch the tab; the venue accepts it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','000000a0-0000-0000-0000-000000000002',true);
DO $$ BEGIN
  BEGIN PERFORM public.dine_venue_board('000000a0-0000-0000-0000-000000000001'); RAISE EXCEPTION 'TEST FAILED: rival read board';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.dine_accept_tab((SELECT v FROM ctx WHERE k='tab')::uuid); RAISE EXCEPTION 'TEST FAILED: rival accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','000000a0-0000-0000-0000-000000000001',true);
DO $$ DECLARE r jsonb; BEGIN
  r := public.dine_venue_board('000000a0-0000-0000-0000-000000000001');
  IF jsonb_array_length(r->'tabs') <> 1 OR r->'tabs'->0->>'status' <> 'requested' THEN RAISE EXCEPTION 'Board wrong: %', r; END IF;
  r := public.dine_accept_tab((SELECT v FROM ctx WHERE k='tab')::uuid);
  IF r->>'status' <> 'open' OR EXISTS (SELECT 1 FROM jsonb_array_elements(r->'items') x WHERE x->>'status' <> 'ordered') THEN RAISE EXCEPTION 'Accept wrong: %', r; END IF;
END $$;
RESET ROLE;

-- 4. Second round from the friend's phone; the kitchen screen sees food only; staff void a drink.
SET LOCAL ROLE anon;
DO $$ DECLARE r jsonb; BEGIN
  r := public.dine_order((SELECT v FROM ctx WHERE k='tab')::uuid, (SELECT v FROM ctx WHERE k='friend'), '[{"id":"000000a2-0000-0000-0000-000000000002","quantity":1}]');
  IF (SELECT max((x->>'round')::int) FROM jsonb_array_elements(r->'items') x) <> 2 THEN RAISE EXCEPTION 'Second round not numbered'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.push_outbox WHERE title='Table 5 ordered' AND body='1× Chapman') THEN RAISE EXCEPTION 'Round not notified'; END IF;
END $$;
INSERT INTO ctx SELECT 'round2', i.id::text FROM public.dine_tab_items i WHERE i.name='Chapman' AND i.round=2;
SET LOCAL ROLE authenticated;
DO $$ DECLARE link jsonb; BEGIN
  link := public.dine_create_kitchen_link('000000a0-0000-0000-0000-000000000001','Grill','food');
  INSERT INTO ctx VALUES ('kitchen', link->>'token');
  PERFORM public.dine_set_item_status((SELECT v FROM ctx WHERE k='round2')::uuid, 'void');
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ DECLARE board jsonb; item uuid; BEGIN
  board := public.dine_kitchen_board((SELECT v FROM ctx WHERE k='kitchen'));
  IF jsonb_array_length(board->'items') <> 1 OR board->'items'->0->>'name' <> 'Suya platter' OR board->'items'->0->>'note' <> 'extra pepper' OR board->'items'->0->>'table' <> 'Table 5' THEN
    RAISE EXCEPTION 'Kitchen board wrong: %', board; END IF;
  item := (board->'items'->0->>'id')::uuid;
  board := public.dine_kitchen_set_status((SELECT v FROM ctx WHERE k='kitchen'), item, 'ready');
  BEGIN
    PERFORM public.dine_kitchen_set_status((SELECT v FROM ctx WHERE k='kitchen'), item, 'void');
    RAISE EXCEPTION 'TEST FAILED: screen voided an item';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.dine_kitchen_board('not-a-link');
    RAISE EXCEPTION 'TEST FAILED: board without a link';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- The guest asks for the bill.
  PERFORM public.dine_request_bill((SELECT v FROM ctx WHERE k='tab')::uuid, (SELECT v FROM ctx WHERE k='token'));
END $$;
RESET ROLE;

-- 5. Paying: the bill is one order (tab lines + tip), no stock change and no receipts; paying closes the tab.
CREATE FUNCTION pg_temp.pay(o_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o public.orders; BEGIN
  SELECT * INTO o FROM public.orders WHERE id = o_id;
  UPDATE public.guest_checkouts SET session_id = 'cs_' || o.id WHERE order_id = o.id;
  PERFORM public.settle_verified_guest_payment(o.id, 'stripe', 'cs_' || o.id, o.total_amount, o.currency, 'pi_' || o.id);
END $$;
INSERT INTO public.wallets(user_id,currency,is_active) VALUES ('000000a0-0000-0000-0000-000000000001','NGN',true)
  ON CONFLICT (user_id) DO UPDATE SET currency='NGN';
DO $$ DECLARE r jsonb; o public.orders; stock integer; BEGIN
  -- A tip above the bill is refused.
  BEGIN
    PERFORM public.reserve_business_web_checkout('000000a0-0000-0000-0000-000000000001','tab','ada@example.test','[]',
      jsonb_build_object('tabId',(SELECT v FROM ctx WHERE k='tab'),'token',(SELECT v FROM ctx WHERE k='token'),'tip',99999),
      gen_random_uuid(),'NG','paystack_card');
    RAISE EXCEPTION 'TEST FAILED: huge tip';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  SELECT available_quantity INTO stock FROM public.products WHERE id='000000a2-0000-0000-0000-000000000001';
  r := public.reserve_business_web_checkout('000000a0-0000-0000-0000-000000000001','tab','ada@example.test','[]',
    jsonb_build_object('tabId',(SELECT v FROM ctx WHERE k='tab'),'token',(SELECT v FROM ctx WHERE k='token'),'tip',1500),
    '000000a9-0000-0000-0000-000000000001','NG','paystack_card');
  o := jsonb_populate_record(null::public.orders, r->'order');
  IF o.total_amount <> 18200 + 1500 THEN RAISE EXCEPTION 'Bill total wrong: %', o.total_amount; END IF;
  IF (SELECT string_agg((x->>'type') || ':' || (x->>'name') || ':' || (x->>'quantity'), ',' ORDER BY x->>'name') FROM jsonb_array_elements(o.items) x)
     <> 'tab_item:Chapman:3,tab_item:Suya platter:2,tip:Tip:1' THEN RAISE EXCEPTION 'Bill lines wrong: %', o.items; END IF;
  IF EXISTS (SELECT 1 FROM public.web_checkout_attempts WHERE request_key='000000a9-0000-0000-0000-000000000001' AND venue_booking ? 'token') THEN RAISE EXCEPTION 'Token stored in attempt'; END IF;
  -- While paying, no more orders and no second payment.
  BEGIN
    PERFORM public.dine_order((SELECT v FROM ctx WHERE k='tab')::uuid, (SELECT v FROM ctx WHERE k='token'), '[{"id":"000000a2-0000-0000-0000-000000000002","quantity":1}]');
    RAISE EXCEPTION 'TEST FAILED: ordered during payment';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  -- A failed payment reopens the bill without touching stock.
  UPDATE public.guest_checkouts SET session_id = 'cs_failed' WHERE order_id = o.id;
  PERFORM public.finish_guest_order(o.id, false, 'cs_failed');
  IF (SELECT status FROM public.dine_tabs WHERE id=(SELECT v FROM ctx WHERE k='tab')::uuid) <> 'billing' THEN RAISE EXCEPTION 'Failed payment did not reopen the bill'; END IF;
  IF (SELECT available_quantity FROM public.products WHERE id='000000a2-0000-0000-0000-000000000001') <> stock THEN RAISE EXCEPTION 'Failed bill changed stock'; END IF;
  -- Second attempt succeeds.
  r := public.reserve_business_web_checkout('000000a0-0000-0000-0000-000000000001','tab','ada@example.test','[]',
    jsonb_build_object('tabId',(SELECT v FROM ctx WHERE k='tab'),'token',(SELECT v FROM ctx WHERE k='friend'),'tip',0),
    '000000a9-0000-0000-0000-000000000002','OTHER','stripe_card');
  o := jsonb_populate_record(null::public.orders, r->'order');
  PERFORM pg_temp.pay(o.id);
  IF (SELECT status FROM public.dine_tabs WHERE id=(SELECT v FROM ctx WHERE k='tab')::uuid) <> 'paid' THEN RAISE EXCEPTION 'Tab not closed after payment'; END IF;
  IF EXISTS (SELECT 1 FROM public.ticket_receipts WHERE order_id = o.id) THEN RAISE EXCEPTION 'Receipts issued for a bill'; END IF;
  IF (SELECT sold_quantity FROM public.products WHERE id='000000a2-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'Sales not counted'; END IF;
  IF (SELECT balance FROM public.wallets WHERE user_id='000000a0-0000-0000-0000-000000000001') <> round(18200/1.04, 2) THEN RAISE EXCEPTION 'Wallet credit wrong'; END IF;
END $$;

-- 6. A new group can sit at Table 5 now; staff open a tab for guests without phones and close it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','000000a0-0000-0000-0000-000000000001',true);
DO $$ DECLARE r jsonb; BEGIN
  r := public.dine_staff_open_tab('000000a1-0000-0000-0000-000000000002','Walk-in',2);
  IF r->>'status' <> 'open' THEN RAISE EXCEPTION 'Staff tab not open'; END IF;
  r := public.dine_staff_order((r->>'id')::uuid, '[{"id":"000000a2-0000-0000-0000-000000000002","quantity":2}]');
  IF (r->'items'->0->>'addedBy') <> 'staff' OR (r->'items'->0->>'status') <> 'ordered' THEN RAISE EXCEPTION 'Staff order wrong: %', r; END IF;
  r := public.dine_close_tab((r->>'id')::uuid, 'Paid cash at the bar');
  IF r->>'status' <> 'closed' THEN RAISE EXCEPTION 'Close failed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ DECLARE r jsonb; BEGIN
  r := public.dine_open_tab('000000a1-0000-0000-0000-000000000001','Bola',2);
  IF r->'tab'->>'status' <> 'requested' THEN RAISE EXCEPTION 'Table not free again'; END IF;
END $$;
RESET ROLE;
-- A declined tab gives its stock back.
DO $$ DECLARE t uuid; BEGIN
  SELECT id INTO t FROM public.dine_tabs WHERE guest_name='Bola';
  PERFORM public.dine_add_items((SELECT x FROM public.dine_tabs x WHERE id=t), '[{"id":"000000a2-0000-0000-0000-000000000001","quantity":3}]', false);
  INSERT INTO ctx VALUES ('bola', t::text);
END $$;
SET LOCAL ROLE authenticated;
SELECT public.dine_decline_tab((SELECT v FROM ctx WHERE k='bola')::uuid, 'Not seated here');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT available_quantity FROM public.products WHERE id='000000a2-0000-0000-0000-000000000001') <> 8 THEN RAISE EXCEPTION 'Decline kept stock'; END IF;
END $$;
ROLLBACK;
