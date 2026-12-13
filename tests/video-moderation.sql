-- Video moderation: visibility, tamper protection, queue and admin decisions.
\set ON_ERROR_STOP on
BEGIN;
-- These checks cover moderation itself, so switch it on for this transaction (it ships paused).
UPDATE public.app_feature_flags SET enabled = true WHERE name = 'video_moderation';
-- Supabase grants app users storage writes; RLS policies decide what is allowed.
GRANT INSERT, SELECT ON storage.objects TO authenticated;
INSERT INTO auth.users(id,email) VALUES
  ('0000000a-0000-0000-0000-000000000001','mod-uploader@example.test'),
  ('0000000a-0000-0000-0000-000000000002','mod-viewer@example.test');
INSERT INTO public.profiles(id,email,user_type,username) VALUES
  ('0000000a-0000-0000-0000-000000000001','mod-uploader@example.test','private','uploader'),
  ('0000000a-0000-0000-0000-000000000002','mod-viewer@example.test','private','viewer');
-- A video that existed before moderation was introduced.
INSERT INTO public.videos(id,user_id,title,video_url,moderation_status)
VALUES ('0000000b-0000-0000-0000-000000000000','0000000a-0000-0000-0000-000000000001','Old club night','https://x/old.mp4','legacy');

-- 1. Uploads start pending even if the client asks for 'approved'.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000a-0000-0000-0000-000000000001',true);
INSERT INTO public.videos(id,user_id,title,video_url,moderation_status)
VALUES ('0000000b-0000-0000-0000-000000000001','0000000a-0000-0000-0000-000000000001','Rooftop party','https://x/1.mp4','approved'),
       ('0000000b-0000-0000-0000-000000000002','0000000a-0000-0000-0000-000000000001','Street protest','https://x/2.mp4','approved');
DO $$ BEGIN
  IF (SELECT count(*) FROM public.videos WHERE moderation_status='pending' AND user_id=auth.uid()) <> 2 THEN
    RAISE EXCEPTION 'New uploads must start pending'; END IF;
  -- The uploader still sees their own pending videos and the legacy one.
  IF (SELECT count(*) FROM public.videos WHERE user_id=auth.uid()) <> 3 THEN
    RAISE EXCEPTION 'Uploader cannot see own videos'; END IF;
END $$;
-- 2. The uploader cannot approve their own video.
UPDATE public.videos SET moderation_status='approved' WHERE id='0000000b-0000-0000-0000-000000000002';
-- 3. Frames can be uploaded for an own pending video only.
INSERT INTO storage.objects(bucket_id,name) VALUES ('moderation-frames','0000000b-0000-0000-0000-000000000001/0.jpg');
DO $$ BEGIN
  BEGIN
    INSERT INTO storage.objects(bucket_id,name) VALUES ('moderation-frames','0000000b-0000-0000-0000-000000000000/0.jpg');
    RAISE EXCEPTION 'TEST FAILED: frames accepted for a non-pending video';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000002')<>'pending' THEN
    RAISE EXCEPTION 'Uploader changed their own moderation status'; END IF;
END $$;

-- 4. Other users see only approved/legacy videos.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000a-0000-0000-0000-000000000002',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.videos WHERE user_id='0000000a-0000-0000-0000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'Pending videos leaked to other users'; END IF;
  IF EXISTS (SELECT 1 FROM public.flagged_videos) THEN RAISE EXCEPTION 'Flag list readable'; END IF;
END $$;
RESET ROLE;

-- 5. The queue claims each video once; a second claim gets nothing.
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public.claim_videos_for_moderation(null,10,false,interval '0 minutes');
  IF n <> 2 THEN RAISE EXCEPTION 'Expected 2 pending claims, got %', n; END IF;
  SELECT count(*) INTO n FROM public.claim_videos_for_moderation(null,10,false,interval '0 minutes');
  IF n <> 0 THEN RAISE EXCEPTION 'Claimed videos were claimed twice'; END IF;
  SELECT count(*) INTO n FROM public.claim_videos_for_moderation(null,10,true,interval '0 minutes');
  IF n <> 1 THEN RAISE EXCEPTION 'Legacy backfill claim failed'; END IF;
END $$;

-- 6. Decisions: approve one, flag the other.
SELECT public.record_video_moderation('0000000b-0000-0000-0000-000000000001',true,'{}','Nightlife',0.97,'test',4);
SELECT public.record_video_moderation('0000000b-0000-0000-0000-000000000002',false,array['political'],'Political rally',0.91,'test',4);
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000002')<>'flagged' THEN
    RAISE EXCEPTION 'Video not flagged'; END IF;
  IF (SELECT status FROM public.flagged_videos WHERE video_id='0000000b-0000-0000-0000-000000000002')<>'flagged' THEN
    RAISE EXCEPTION 'Flag row missing'; END IF;
  IF (SELECT count(*) FROM public.flagged_videos_review)<>1 THEN RAISE EXCEPTION 'Review view empty'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000a-0000-0000-0000-000000000002',true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'Flagged video visible to another user'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'Approved video hidden'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','0000000a-0000-0000-0000-000000000001',true);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'Uploader lost sight of their flagged video'; END IF;
  IF (SELECT reason FROM public.flagged_videos WHERE video_id='0000000b-0000-0000-0000-000000000002')<>'Political rally' THEN
    RAISE EXCEPTION 'Uploader cannot read their flag reason'; END IF;
END $$;
-- 7. Editing an approved video's text sends it back to review.
UPDATE public.videos SET title='Rooftop party (edited)' WHERE id='0000000b-0000-0000-0000-000000000001';
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000001')<>'pending' THEN
    RAISE EXCEPTION 'Edited video skipped re-check'; END IF;
END $$;

-- 8. Admin releases (dashboard edit) and removes.
UPDATE public.flagged_videos SET status='released' WHERE video_id='0000000b-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000002')<>'approved' THEN
    RAISE EXCEPTION 'Release did not publish the video'; END IF;
  IF EXISTS (SELECT 1 FROM public.flagged_videos WHERE video_id='0000000b-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'Released video still in the flag list'; END IF;
  IF (SELECT count(*) FROM public.video_moderation_log WHERE video_id='0000000b-0000-0000-0000-000000000002' AND decision='released') <> 1 THEN
    RAISE EXCEPTION 'Release not logged'; END IF;
END $$;
SELECT public.remove_flagged_video('0000000b-0000-0000-0000-000000000002','Policy breach');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000a-0000-0000-0000-000000000001',true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'Removed video still visible to uploader'; END IF;
END $$;
RESET ROLE;
-- A late automatic decision never overrides an admin's removal.
DO $$ BEGIN
  IF public.record_video_moderation('0000000b-0000-0000-0000-000000000002',true,'{}','late',1,'test',1)<>'removed' THEN
    RAISE EXCEPTION 'Late decision overrode removal'; END IF;
END $$;

-- 9. Repeated failures end with a human review instead of an endless retry.
UPDATE public.videos SET moderation_attempts=5 WHERE id='0000000b-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF public.release_video_moderation_claim('0000000b-0000-0000-0000-000000000001','timeout')<>'flagged' THEN
    RAISE EXCEPTION 'Failed checks were not escalated'; END IF;
END $$;

-- 10. App users cannot call the queue functions.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.claim_videos_for_moderation(null,1,false,interval '0 minutes');
    RAISE EXCEPTION 'TEST FAILED: app user claimed moderation work';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.release_flagged_video('0000000b-0000-0000-0000-000000000002',null);
    RAISE EXCEPTION 'TEST FAILED: app user released a video';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- A definer-rights edit must not bypass the authenticated uploader guard.
UPDATE public.videos SET moderation_status='approved' WHERE id='0000000b-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claim.role','authenticated',true);
UPDATE public.videos SET title='Changed through a definer-rights path' WHERE id='0000000b-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claim.role','',true);
DO $$ BEGIN
 IF (SELECT moderation_status FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000001')<>'pending' THEN RAISE EXCEPTION 'Definer edit bypassed recheck'; END IF;
END $$;
UPDATE public.videos SET moderation_claimed_at=now() WHERE id='0000000b-0000-0000-0000-000000000001';
DO $$ BEGIN
 PERFORM public.record_video_moderation('0000000b-0000-0000-0000-000000000001',true,'{}','stale',1,'test',6,now()-interval '1 minute');
 IF (SELECT moderation_status FROM public.videos WHERE id='0000000b-0000-0000-0000-000000000001')<>'pending' THEN RAISE EXCEPTION 'Stale worker approved changed media'; END IF;
END $$;

ROLLBACK;
