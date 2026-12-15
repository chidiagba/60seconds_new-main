-- Pausing automatic video moderation: uploads publish at once, nothing waits for a check.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('00000050-0000-0000-0000-000000000001','dj@example.test');
INSERT INTO public.profiles(id,email,user_type) VALUES ('00000050-0000-0000-0000-000000000001','dj@example.test','private');
DO $$ BEGIN
  IF public.video_moderation_enabled() THEN RAISE EXCEPTION 'Moderation should be paused after the migration'; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE moderation_status = 'pending') THEN RAISE EXCEPTION 'Pending videos left after pausing'; END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000050-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
INSERT INTO public.videos(id,user_id,title,video_url) VALUES ('00000051-0000-0000-0000-000000000001','00000050-0000-0000-0000-000000000001','Friday set','v/1.mp4');
UPDATE public.videos SET title = 'Friday set (edit)' WHERE id = '00000051-0000-0000-0000-000000000001';
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='00000051-0000-0000-0000-000000000001') <> 'approved' THEN RAISE EXCEPTION 'Upload not published while paused'; END IF;
END $$;

-- Turning it back on: new uploads wait for the check again.
UPDATE public.app_feature_flags SET enabled = true WHERE name = 'video_moderation';
SET LOCAL ROLE authenticated;
INSERT INTO public.videos(id,user_id,title,video_url) VALUES ('00000051-0000-0000-0000-000000000002','00000050-0000-0000-0000-000000000001','Saturday set','v/2.mp4');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='00000051-0000-0000-0000-000000000002') <> 'pending' THEN RAISE EXCEPTION 'Moderation did not resume'; END IF;
END $$;
-- App users cannot read or change the switch.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    UPDATE public.app_feature_flags SET enabled = false;
    RAISE EXCEPTION 'TEST FAILED: app user changed the switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
