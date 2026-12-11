-- Floor plans: floors and buildings, colours and shapes, availability blocks.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email) VALUES
  ('00000020-0000-0000-0000-000000000001','club@example.test'),
  ('00000020-0000-0000-0000-000000000002','rival@example.test'),
  ('00000020-0000-0000-0000-000000000003','guest@example.test');
INSERT INTO public.profiles(id,email,user_type,business_name) VALUES
  ('00000020-0000-0000-0000-000000000001','club@example.test','business','Club'),
  ('00000020-0000-0000-0000-000000000002','rival@example.test','business','Rival'),
  ('00000020-0000-0000-0000-000000000003','guest@example.test','private',null);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000020-0000-0000-0000-000000000001',true);

-- An older app that sends no floor still works: the venue's first floor is created for it.
INSERT INTO public.venue_tables(id,venue_id,name,max_guests,minimum_spend,currency)
VALUES ('00000021-0000-0000-0000-000000000001','00000020-0000-0000-0000-000000000001','T1',6,100,'EUR');
DO $$ DECLARE main uuid; BEGIN
  SELECT area_id INTO main FROM public.venue_tables WHERE id='00000021-0000-0000-0000-000000000001';
  IF main IS NULL THEN RAISE EXCEPTION 'No floor assigned'; END IF;
  IF (SELECT building || ' / ' || name FROM public.venue_areas WHERE id=main) <> 'Main building / Main floor' THEN RAISE EXCEPTION 'Default floor wrong'; END IF;
  IF (SELECT jsonb_array_length(features) FROM public.venue_areas WHERE id=main) <> 4 THEN RAISE EXCEPTION 'Default landmarks missing'; END IF;
END $$;

-- New floors and buildings; tables with any colour and shape, anywhere on the plan; bulk insert from a photo import.
INSERT INTO public.venue_areas(id,venue_id,building,name,sort_order,features) VALUES
  ('00000022-0000-0000-0000-000000000002','00000020-0000-0000-0000-000000000001','Main building','Rooftop',1,'[]'),
  ('00000022-0000-0000-0000-000000000003','00000020-0000-0000-0000-000000000001','Garden house','Ground floor',2,
   '[{"id":"s","kind":"stage","label":"STAGE","x":50,"y":10,"w":40,"h":10}]');
INSERT INTO public.venue_tables(venue_id,area_id,name,max_guests,map_x,map_y,map_color,map_shape) VALUES
  ('00000020-0000-0000-0000-000000000001','00000022-0000-0000-0000-000000000002','R1',4,3,97,'#7C3AED','round'),
  ('00000020-0000-0000-0000-000000000001','00000022-0000-0000-0000-000000000002','R2',8,50,50,'#22c55e','long'),
  ('00000020-0000-0000-0000-000000000001','00000022-0000-0000-0000-000000000003','G1',10,20,30,'#eab308','booth');
UPDATE public.venue_tables SET map_x=12.5, map_y=88.25 WHERE id='00000021-0000-0000-0000-000000000001';  -- drag

DO $$ BEGIN
  BEGIN
    INSERT INTO public.venue_tables(venue_id,name,map_color) VALUES ('00000020-0000-0000-0000-000000000001','Bad','red');
    RAISE EXCEPTION 'TEST FAILED: non-hex colour';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.venue_tables(venue_id,name,map_shape) VALUES ('00000020-0000-0000-0000-000000000001','Bad','star');
    RAISE EXCEPTION 'TEST FAILED: unknown shape';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.venue_areas SET features='[{"kind":"bar","label":"BAR","x":150,"y":10,"w":10,"h":10}]' WHERE id='00000022-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'TEST FAILED: landmark off the plan';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM public.venue_areas WHERE id='00000022-0000-0000-0000-000000000003';
    RAISE EXCEPTION 'TEST FAILED: floor with tables deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
UPDATE public.venue_areas SET features = features || '[{"id":"wc","kind":"toilets","label":"WC","x":90,"y":90,"w":8,"h":6}]',
  background_path='00000020-0000-0000-0000-000000000001/floors/photo.jpg'
 WHERE id='00000022-0000-0000-0000-000000000002';

-- Another business can neither use nor change this venue's floors.
SELECT set_config('request.jwt.claim.sub','00000020-0000-0000-0000-000000000002',true);
DO $$ DECLARE n integer; BEGIN
  BEGIN
    INSERT INTO public.venue_tables(venue_id,area_id,name) VALUES ('00000020-0000-0000-0000-000000000002','00000022-0000-0000-0000-000000000002','Sneaky');
    RAISE EXCEPTION 'TEST FAILED: table placed on another venue''s floor';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.venue_areas SET name='Hacked' WHERE venue_id='00000020-0000-0000-0000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'Rival renamed a floor'; END IF;
  BEGIN
    PERFORM public.set_table_availability(ARRAY['00000021-0000-0000-0000-000000000001'::uuid], now(), now() + interval '1 day', false);
    RAISE EXCEPTION 'TEST FAILED: rival blocked a table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM public.venue_table_blocks) THEN RAISE EXCEPTION 'Rival reads blocks'; END IF;
END $$;

-- Guests can see floors (to draw the plan).
SELECT set_config('request.jwt.claim.sub','00000020-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.venue_areas WHERE venue_id='00000020-0000-0000-0000-000000000001') <> 3 THEN RAISE EXCEPTION 'Guest cannot see floors'; END IF;
END $$;
-- A guest's paid booking on T1 at 22:00 (written as checkout writes it).
RESET ROLE;
CREATE FUNCTION pg_temp.book(t uuid, at timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.table_reservations(table_id,venue_id,guest_id,party_size,starts_at,ends_at,status)
  SELECT t, venue_id, '00000020-0000-0000-0000-000000000003', 2, at, at + interval '3 hours', 'confirmed' FROM public.venue_tables WHERE id = t;
$$;
SELECT pg_temp.book('00000021-0000-0000-0000-000000000001', date_trunc('day', now()) + interval '2 days 22 hours');
SET LOCAL ROLE authenticated;

-- Availability: block tomorrow for the whole Rooftop and T1; T1 is booked so it is skipped.
SELECT set_config('request.jwt.claim.sub','00000020-0000-0000-0000-000000000001',true);
DO $$ DECLARE r jsonb; tomorrow timestamptz := date_trunc('day', now()) + interval '2 days'; rooftop uuid[]; BEGIN
  SELECT array_agg(id) INTO rooftop FROM public.venue_tables WHERE area_id='00000022-0000-0000-0000-000000000002';
  r := public.set_table_availability(rooftop || '00000021-0000-0000-0000-000000000001'::uuid, tomorrow, tomorrow + interval '1 day', false, 'Private party');
  IF r <> '{"changed": 2, "booked": 1}'::jsonb THEN RAISE EXCEPTION 'Block result wrong: %', r; END IF;
  r := public.set_table_availability(rooftop, tomorrow, tomorrow + interval '1 day', false);  -- already blocked
  IF (r->>'changed')::int <> 0 THEN RAISE EXCEPTION 'Double block: %', r; END IF;
  IF (SELECT count(*) FROM public.get_table_availability('00000020-0000-0000-0000-000000000001', tomorrow, tomorrow + interval '1 day') WHERE kind='blocked') <> 2 THEN
    RAISE EXCEPTION 'Blocks not reported as busy'; END IF;
  IF (SELECT count(*) FROM public.get_table_availability('00000020-0000-0000-0000-000000000001', tomorrow, tomorrow + interval '1 day') WHERE kind='booking') <> 1 THEN
    RAISE EXCEPTION 'Booking not reported'; END IF;

  -- A week-long block on R2, then re-open one night in the middle: the block is split around it.
  r := public.set_table_availability(ARRAY[rooftop[2]], tomorrow + interval '3 days', tomorrow + interval '10 days', false, 'Repairs');
  r := public.set_table_availability(ARRAY[rooftop[2]], tomorrow + interval '5 days', tomorrow + interval '6 days', true);
  IF (SELECT string_agg(to_char(starts_at - tomorrow, 'DD') || '-' || to_char(ends_at - tomorrow, 'DD') || ':' || reason, ',' ORDER BY starts_at)
        FROM public.venue_table_blocks WHERE table_id = rooftop[2] AND starts_at >= tomorrow + interval '3 days') <> '03-05:Repairs,06-10:Repairs' THEN
    RAISE EXCEPTION 'Split wrong: %', (SELECT string_agg(starts_at::text || '→' || ends_at::text, ', ') FROM public.venue_table_blocks WHERE table_id = rooftop[2]);
  END IF;
  -- Re-open tomorrow on the Rooftop.
  r := public.set_table_availability(rooftop, tomorrow, tomorrow + interval '1 day', true);
  IF (r->>'changed')::int <> 2 THEN RAISE EXCEPTION 'Reopen wrong: %', r; END IF;
  -- Close it again for the booking test below.
  PERFORM public.set_table_availability(rooftop, tomorrow, tomorrow + interval '1 day', false);
END $$;

-- No booking may start inside a block, on any path.
RESET ROLE;
DO $$ DECLARE r1 uuid; BEGIN
  SELECT id INTO r1 FROM public.venue_tables WHERE name='R1';
  BEGIN
    PERFORM pg_temp.book(r1, date_trunc('day', now()) + interval '2 days 21 hours');
    RAISE EXCEPTION 'TEST FAILED: booked a blocked table';
  EXCEPTION WHEN raise_exception THEN
    IF sqlerrm <> 'This table is not available at that time' THEN RAISE; END IF;
  END;
  -- A booking that starts the night before and runs past midnight is fine.
  PERFORM pg_temp.book(r1, date_trunc('day', now()) + interval '1 day 22 hours');
END $$;

-- Deleting a table removes its blocks.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000020-0000-0000-0000-000000000001',true);
DELETE FROM public.venue_tables WHERE name='R2';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.venue_table_blocks b LEFT JOIN public.venue_tables t ON t.id=b.table_id WHERE t.id IS NULL) THEN RAISE EXCEPTION 'Orphan blocks'; END IF;
END $$;
-- An empty floor can be deleted.
DELETE FROM public.venue_tables WHERE area_id='00000022-0000-0000-0000-000000000003';
DELETE FROM public.venue_areas WHERE id='00000022-0000-0000-0000-000000000003';
RESET ROLE;
ROLLBACK;
