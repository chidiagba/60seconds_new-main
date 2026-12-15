-- Run against the dedicated rebuilt test database. All fixtures and DDL roll back.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('000000b0-0000-0000-0000-000000000001','currency-upgrade-empty@example.test','{}'),
 ('000000b0-0000-0000-0000-000000000002','currency-upgrade-funded@example.test','{}');
INSERT INTO public.profiles(id,email,user_type,currency) VALUES
 ('000000b0-0000-0000-0000-000000000001','currency-upgrade-empty@example.test','business','USD'),
 ('000000b0-0000-0000-0000-000000000002','currency-upgrade-funded@example.test','business','USD');
INSERT INTO public.wallets(user_id,currency,balance,is_active) VALUES
 ('000000b0-0000-0000-0000-000000000001','USD',0,true),
 ('000000b0-0000-0000-0000-000000000002','USD',25,true)
ON CONFLICT(user_id) DO UPDATE SET currency='USD',balance=excluded.balance;
INSERT INTO public.products(business_id,name,price,type,available_quantity,currency) VALUES
 ('000000b0-0000-0000-0000-000000000001','Upgrade empty menu',35,'drink',10,'USD'),
 ('000000b0-0000-0000-0000-000000000002','Upgrade funded menu',35,'drink',10,'USD');
-- Simulate accounts created before profile location synchronization existed.
ALTER TABLE auth.users DISABLE TRIGGER sync_profile_location_from_auth;
UPDATE auth.users SET raw_user_meta_data='{"country":"Ghana","country_code":"GH","location_city":"Accra"}'
 WHERE id IN ('000000b0-0000-0000-0000-000000000001','000000b0-0000-0000-0000-000000000002');
ALTER TABLE auth.users ENABLE TRIGGER sync_profile_location_from_auth;
\ir ../supabase/migrations/20261215105000_profile_location_sync.sql
\ir ../supabase/migrations/20261215110000_country_currency.sql
DO $$ BEGIN
 IF (SELECT country_code || '|' || location_city || '|' || currency FROM public.profiles WHERE id='000000b0-0000-0000-0000-000000000001') IS DISTINCT FROM 'GH|Accra|GHS'
 OR (SELECT currency FROM public.wallets WHERE user_id='000000b0-0000-0000-0000-000000000001') IS DISTINCT FROM 'GHS'
 OR (SELECT currency FROM public.products WHERE name='Upgrade empty menu') IS DISTINCT FROM 'GHS'
 OR (SELECT outcome FROM public.currency_fix_report WHERE profile_id='000000b0-0000-0000-0000-000000000001') IS DISTINCT FROM 'moved'
 THEN RAISE EXCEPTION 'Existing empty account did not move to its signup country currency'; END IF;
 IF (SELECT currency FROM public.profiles WHERE id='000000b0-0000-0000-0000-000000000002') IS DISTINCT FROM 'USD'
 OR (SELECT currency FROM public.products WHERE name='Upgrade funded menu') IS DISTINCT FROM 'USD'
 OR NOT EXISTS (SELECT 1 FROM public.wallets WHERE user_id='000000b0-0000-0000-0000-000000000002' AND currency='USD' AND balance=25)
 OR (SELECT outcome FROM public.currency_fix_report WHERE profile_id='000000b0-0000-0000-0000-000000000002') IS DISTINCT FROM 'needs review'
 THEN RAISE EXCEPTION 'Existing USD funds must stay USD and be reported for review'; END IF;
END $$;
ROLLBACK;
