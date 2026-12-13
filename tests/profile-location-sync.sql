-- Sign-up country and city reach profiles, also for rows created without them; edits are kept.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  ('00000080-0000-0000-0000-000000000001','late@example.test','{}'),
  ('00000080-0000-0000-0000-000000000002','edited@example.test','{"country":"Ghana","country_code":"GH","location_city":"Accra"}');
-- A profile row created before the sign-up data arrived (older flows).
INSERT INTO public.profiles(id,email,user_type) VALUES ('00000080-0000-0000-0000-000000000001','late@example.test','private');
UPDATE auth.users SET raw_user_meta_data = '{"country":"Nigeria","country_code":"ng","location_city":" Lagos "}' WHERE id = '00000080-0000-0000-0000-000000000001';
-- A user who later moved and edited their city keeps it.
INSERT INTO public.profiles(id,email,user_type,location_city) VALUES ('00000080-0000-0000-0000-000000000002','edited@example.test','private','Kumasi');
UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"marketing":"yes"}' WHERE id = '00000080-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT country || '|' || country_code || '|' || location_city FROM public.profiles WHERE id='00000080-0000-0000-0000-000000000001') <> 'Nigeria|NG|Lagos' THEN
    RAISE EXCEPTION 'Late sign-up data not copied: %', (SELECT row(country, country_code, location_city) FROM public.profiles WHERE id='00000080-0000-0000-0000-000000000001'); END IF;
  IF (SELECT location_city FROM public.profiles WHERE id='00000080-0000-0000-0000-000000000002') <> 'Kumasi' THEN RAISE EXCEPTION 'Edited city overwritten'; END IF;
  IF (SELECT country FROM public.profiles WHERE id='00000080-0000-0000-0000-000000000002') <> 'Ghana' THEN RAISE EXCEPTION 'Missing country not filled'; END IF;
  IF has_function_privilege('authenticated','public.fill_profile_location(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Backfill exposed to app users'; END IF;
END $$;
ROLLBACK;
