-- Prices default to the currency of the business's country.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF public.currency_for_country('gh') <> 'GHS' OR public.currency_for_country('CI') <> 'XOF' OR public.currency_for_country('CM') <> 'XAF'
     OR public.currency_for_country('NG') <> 'NGN' OR public.currency_for_country('CH') <> 'CHF' OR public.currency_for_country('DE') <> 'EUR'
     OR public.currency_for_country('US') <> 'USD' OR public.currency_for_country('ZZ') IS NOT NULL OR public.currency_for_country(null) IS NOT NULL THEN
    RAISE EXCEPTION 'Country currencies wrong'; END IF;
END $$;

-- New accounts: an older app sends USD for Ghana; the country wins. A US business keeps USD.
INSERT INTO auth.users(id,email) VALUES
  ('00000060-0000-0000-0000-000000000001','accra@example.test'),
  ('00000060-0000-0000-0000-000000000002','abidjan@example.test'),
  ('00000060-0000-0000-0000-000000000003','miami@example.test');
INSERT INTO public.profiles(id,email,user_type,business_name,country_code,currency) VALUES
  ('00000060-0000-0000-0000-000000000001','accra@example.test','business','Accra Lounge','GH','USD'),
  ('00000060-0000-0000-0000-000000000002','abidjan@example.test','business','Abidjan Club','CI',null),
  ('00000060-0000-0000-0000-000000000003','miami@example.test','business','Miami Bar','US','USD');
DO $$ BEGIN
  IF (SELECT string_agg(currency, ',' ORDER BY id) FROM public.profiles WHERE id::text LIKE '00000060-%') <> 'GHS,XOF,USD' THEN
    RAISE EXCEPTION 'New profile currencies: %', (SELECT string_agg(coalesce(currency,'∅'), ',' ORDER BY id) FROM public.profiles WHERE id::text LIKE '00000060-%'); END IF;
  IF EXISTS (SELECT 1 FROM public.wallets WHERE user_id = '00000060-0000-0000-0000-000000000001' AND currency <> 'GHS') THEN RAISE EXCEPTION 'Wallet not in GHS'; END IF;
END $$;

-- Menu items, events, tables and vouchers saved without a currency take the business's.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000060-0000-0000-0000-000000000001',true);
INSERT INTO public.products(business_id,event_id,name,price,type,available_quantity,is_active) VALUES
  ('00000060-0000-0000-0000-000000000001',null,'Club beer',35,'drink',100,true);
RESET ROLE;
INSERT INTO public.events(id,user_id,business_id,event_name,start_date,end_date,location_name,timezone) VALUES
  ('00000061-0000-0000-0000-000000000001','00000060-0000-0000-0000-000000000001','00000060-0000-0000-0000-000000000001','Accra Nights',now()+interval '3 days',now()+interval '3 days 6 hours','Osu','Africa/Accra');
INSERT INTO public.products(business_id,event_id,name,price,type,available_quantity,is_active) VALUES
  ('00000060-0000-0000-0000-000000000001','00000061-0000-0000-0000-000000000001','Entry',100,'ticket',100,true);
INSERT INTO public.venue_tables(venue_id,name,max_guests) VALUES ('00000060-0000-0000-0000-000000000002','VIP',6);
DO $$ BEGIN
  IF (SELECT currency FROM public.products WHERE name='Club beer') <> 'GHS' THEN RAISE EXCEPTION 'Menu item not in GHS'; END IF;
  IF (SELECT currency FROM public.events WHERE id='00000061-0000-0000-0000-000000000001') <> 'GHS' THEN RAISE EXCEPTION 'Event not in GHS'; END IF;
  IF (SELECT currency FROM public.products WHERE name='Entry') <> 'GHS' THEN RAISE EXCEPTION 'Ticket not in GHS'; END IF;
  IF (SELECT currency FROM public.venue_tables WHERE name='VIP') <> 'XOF' THEN RAISE EXCEPTION 'Table not in XOF'; END IF;
END $$;
-- A currency chosen on purpose is kept.
INSERT INTO public.products(business_id,event_id,name,price,type,available_quantity,is_active,currency) VALUES
  ('00000060-0000-0000-0000-000000000003',null,'Mojito',12,'drink',10,true,'usd');
DO $$ BEGIN IF (SELECT currency FROM public.products WHERE name='Mojito') <> 'USD' THEN RAISE EXCEPTION 'Explicit currency changed'; END IF; END $$;
ROLLBACK;
