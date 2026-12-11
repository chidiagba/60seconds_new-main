-- Menu photo import: food items, sections and order, and private photo uploads.
\set ON_ERROR_STOP on
BEGIN;
-- Supabase grants app users storage writes; RLS policies decide what is allowed.
GRANT INSERT, SELECT, DELETE ON storage.objects TO authenticated;
INSERT INTO auth.users(id,email) VALUES
  ('0000000c-0000-0000-0000-000000000011','menu-bar@example.test'),
  ('0000000c-0000-0000-0000-000000000012','menu-person@example.test');
INSERT INTO public.profiles(id,email,user_type,username,business_name,currency) VALUES
  ('0000000c-0000-0000-0000-000000000011','menu-bar@example.test','business','menubar','Menu Bar','EUR'),
  ('0000000c-0000-0000-0000-000000000012','menu-person@example.test','private','menuperson',null,'EUR');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000011',true);
-- A business saves imported items with sections, order and a food type.
INSERT INTO public.products(business_id,event_id,name,price,currency,type,available_quantity,menu_section,menu_position) VALUES
  ('0000000c-0000-0000-0000-000000000011',null,'Suya',7,'EUR','food',10,'Bites',3),
  ('0000000c-0000-0000-0000-000000000011',null,'Negroni',11,'EUR','drink',10,'Cocktails',2),
  ('0000000c-0000-0000-0000-000000000011',null,'Spritz',9,'EUR','drink',10,'Cocktails',1);
-- Menu photos go into the business's own folder only.
INSERT INTO storage.objects(bucket_id,name) VALUES ('menu-scans','0000000c-0000-0000-0000-000000000011/page1.jpg');
DO $$ BEGIN
  BEGIN
    INSERT INTO storage.objects(bucket_id,name) VALUES ('menu-scans','0000000c-0000-0000-0000-000000000012/page1.jpg');
    RAISE EXCEPTION 'TEST FAILED: uploaded into another account''s folder';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.products(business_id,event_id,name,price,currency,type,available_quantity)
    VALUES ('0000000c-0000-0000-0000-000000000011',null,'Bad',1,'EUR','service',1);
    RAISE EXCEPTION 'TEST FAILED: unknown product type accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
-- A private account cannot upload menu photos at all.
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000012',true);
DO $$ BEGIN
  BEGIN
    INSERT INTO storage.objects(bucket_id,name) VALUES ('menu-scans','0000000c-0000-0000-0000-000000000012/page1.jpg');
    RAISE EXCEPTION 'TEST FAILED: private account uploaded a menu photo';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- The QR page lists the menu in the business's order, with sections.
DO $$ DECLARE menu jsonb := public.public_business_storefront('0000000c-0000-0000-0000-000000000011')->'menu'; BEGIN
  IF (SELECT array_agg(value->>'name' ORDER BY ordinality) FROM jsonb_array_elements(menu) WITH ORDINALITY) <> array['Spritz','Negroni','Suya'] THEN
    RAISE EXCEPTION 'Menu not in business order: %', menu; END IF;
  IF menu->0->>'section' <> 'Cocktails' OR menu->2->>'type' <> 'food' THEN RAISE EXCEPTION 'Section or type missing: %', menu; END IF;
END $$;

-- Food sells through the same guest checkout as drinks.
DO $$ DECLARE r jsonb; BEGIN
  r := public.reserve_business_web_checkout('0000000c-0000-0000-0000-000000000011','menu','eater@example.test',
    jsonb_build_array(jsonb_build_object('id',(SELECT id FROM public.products WHERE name='Suya' AND business_id='0000000c-0000-0000-0000-000000000011'),'quantity',2)),
    null,'00000000-0000-4000-8000-000000000201','OTHER','stripe_card');
  IF (r->'order'->>'total_amount')::numeric <> 14.56 OR r->'order'->'items'->0->>'type' <> 'food' THEN RAISE EXCEPTION 'Food order wrong: %', r; END IF;
END $$;
ROLLBACK;
