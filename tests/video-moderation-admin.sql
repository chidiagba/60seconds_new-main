-- Admin review of flagged and pending videos: access, approve, reject, file clean-up.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email) VALUES
  ('0000000c-0000-0000-0000-000000000001','uploader-r@example.test'),
  ('0000000c-0000-0000-0000-000000000002','viewer-r@example.test'),
  ('0000000c-0000-0000-0000-000000000003','admin-r@example.test');
INSERT INTO public.profiles(id,email,user_type,username) VALUES
  ('0000000c-0000-0000-0000-000000000001','uploader-r@example.test','business','club_r'),
  ('0000000c-0000-0000-0000-000000000002','viewer-r@example.test','private','viewer_r'),
  ('0000000c-0000-0000-0000-000000000003','admin-r@example.test','private','admin_r');

-- Three uploads: two will be flagged by the automatic check, one stays pending.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
INSERT INTO public.videos(id,user_id,title,video_url,thumbnail_url,watermarked_video_url) VALUES
  ('0000000d-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001','Dark club set','https://p.supabase.co/storage/v1/object/public/videos/u/1.mp4','https://p.supabase.co/storage/v1/object/public/images/u/1.jpg',null),
  ('0000000d-0000-0000-0000-000000000002','0000000c-0000-0000-0000-000000000001','Street fight','https://p.supabase.co/storage/v1/object/public/videos/u/2.mp4','https://p.supabase.co/storage/v1/object/public/images/u/2.jpg','https://p.supabase.co/storage/v1/object/public/videos/u/2-wm.mp4'),
  ('0000000d-0000-0000-0000-000000000003','0000000c-0000-0000-0000-000000000001','Rooftop opening','https://p.supabase.co/storage/v1/object/public/videos/u/3.mp4',null,null);
RESET ROLE;
SELECT public.record_video_moderation('0000000d-0000-0000-0000-000000000001',false,array['low_confidence'],'Too dark to tell',0.4,'test',6);
SELECT public.record_video_moderation('0000000d-0000-0000-0000-000000000002',false,array['violence'],'People fighting',0.95,'test',6);

-- 1. Nobody is an admin yet: the review list and decisions are refused.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  IF public.is_moderation_admin() THEN RAISE EXCEPTION 'Non-admin reported as admin'; END IF;
  BEGIN
    PERFORM public.moderation_review_queue('flagged');
    RAISE EXCEPTION 'TEST FAILED: non-admin read the review list';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.moderation_decide('0000000d-0000-0000-0000-000000000002','approve');
    RAISE EXCEPTION 'TEST FAILED: non-admin approved a video';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM 1 FROM public.moderation_admins;
    RAISE EXCEPTION 'TEST FAILED: app users can read the admin list';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- Users cannot add themselves as admins.
DO $$ BEGIN
  BEGIN
    INSERT INTO public.moderation_admins(user_id) VALUES ('0000000c-0000-0000-0000-000000000003');
    RAISE EXCEPTION 'TEST FAILED: user made themselves admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- 2. Make the admin (as done in the SQL editor).
INSERT INTO public.moderation_admins(user_id, note) VALUES ('0000000c-0000-0000-0000-000000000003','Content lead');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000003',true);
DO $$ DECLARE q jsonb; BEGIN
  IF NOT public.is_moderation_admin() THEN RAISE EXCEPTION 'Admin not recognised'; END IF;
  q := public.moderation_review_queue('flagged');
  IF (q->'counts'->>'flagged')::int <> 2 OR (q->'counts'->>'pending')::int <> 1 THEN RAISE EXCEPTION 'Wrong counts: %', q->'counts'; END IF;
  IF jsonb_array_length(q->'items') <> 2 THEN RAISE EXCEPTION 'Flagged list should have 2 items'; END IF;
  IF q->'items'->0->>'video_id' <> '0000000d-0000-0000-0000-000000000001' THEN RAISE EXCEPTION 'Oldest flag should come first'; END IF;
  IF q->'items'->0->>'video_url' IS NULL OR q->'items'->0->>'uploader_email' <> 'uploader-r@example.test' OR q->'items'->0->>'reason' <> 'Too dark to tell' THEN
    RAISE EXCEPTION 'Review item lacks what an admin needs: %', q->'items'->0; END IF;
  q := public.moderation_review_queue('pending');
  IF jsonb_array_length(q->'items') <> 1 OR q->'items'->0->>'video_id' <> '0000000d-0000-0000-0000-000000000003' THEN RAISE EXCEPTION 'Pending list wrong'; END IF;
  BEGIN
    PERFORM public.moderation_review_queue('everything');
    RAISE EXCEPTION 'TEST FAILED: unknown list accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;

-- 3. Approve a flagged video: it is released to everyone's feed.
DO $$ DECLARE r jsonb; BEGIN
  r := public.moderation_decide('0000000d-0000-0000-0000-000000000001','approve','Club lighting, fine');
  IF r->>'status' <> 'approved' OR jsonb_array_length(r->'files') <> 0 THEN RAISE EXCEPTION 'Approve result wrong: %', r; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000001') <> 'approved' THEN RAISE EXCEPTION 'Approval did not publish the video'; END IF;
  IF (SELECT status||'|'||reviewed_by||'|'||admin_note FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000001')
     <> 'released|admin-r@example.test|Club lighting, fine' THEN RAISE EXCEPTION 'Decision not recorded'; END IF;
END $$;

-- 4. Reject a flagged video: hidden for everyone, files returned for deletion.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000003',true);
DO $$ DECLARE r jsonb; BEGIN
  r := public.moderation_decide('0000000d-0000-0000-0000-000000000002','reject','Violence');
  IF r->>'status' <> 'removed' OR jsonb_array_length(r->'files') <> 3 THEN RAISE EXCEPTION 'Reject result wrong: %', r; END IF;
  BEGIN
    PERFORM public.moderation_decide('0000000d-0000-0000-0000-000000000002','approve');
    RAISE EXCEPTION 'TEST FAILED: a rejected video was approved again';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.moderation_decide('0000000d-0000-0000-0000-000000000002','maybe');
    RAISE EXCEPTION 'TEST FAILED: unknown decision accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;

-- 5. Approve a pending video that was never checked automatically.
SELECT public.moderation_decide('0000000d-0000-0000-0000-000000000003','approve');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000003') <> 'approved' THEN RAISE EXCEPTION 'Pending approval failed'; END IF;
  IF (SELECT status FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000003') <> 'released' THEN RAISE EXCEPTION 'Pending approval not recorded'; END IF;
  -- A late automatic result does not undo the admin's approval.
  IF public.record_video_moderation('0000000d-0000-0000-0000-000000000003',false,array['other_unsafe'],'late',0.9,'test',1) <> 'approved' THEN
    RAISE EXCEPTION 'Late check overrode admin approval'; END IF;
END $$;

-- 6. What other users and the uploader see now.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000002',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.videos WHERE user_id='0000000c-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'Viewer should see the 2 approved videos'; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Rejected video visible'; END IF;
  IF (SELECT count(*) FROM public.random_video_feed('seed',20,0) WHERE user_id='0000000c-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'Approved videos missing from the feed'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000001',true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Rejected video visible to uploader'; END IF;
END $$;
-- The guard still protects moderation fields from the uploader, and edits still trigger a re-check.
UPDATE public.videos SET moderation_status='approved' WHERE id='0000000d-0000-0000-0000-000000000002';
UPDATE public.videos SET title='Rooftop opening night' WHERE id='0000000d-0000-0000-0000-000000000003';
RESET ROLE;
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') <> 'removed' THEN RAISE EXCEPTION 'Uploader undid a rejection'; END IF;
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000003') <> 'pending' THEN RAISE EXCEPTION 'Edit after approval skipped the re-check'; END IF;
END $$;

-- 7. Lists of decisions.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  IF jsonb_array_length(public.moderation_review_queue('rejected')->'items') <> 1 THEN RAISE EXCEPTION 'Rejected list wrong'; END IF;
  IF jsonb_array_length(public.moderation_review_queue('approved')->'items') <> 1 THEN RAISE EXCEPTION 'Approved list wrong'; END IF;
END $$;
RESET ROLE;

-- 8. File clean-up, also for removals made in the Table Editor.
-- A cover image another visible video also uses is never deleted.
INSERT INTO public.videos(id,user_id,title,video_url,thumbnail_url,moderation_status) VALUES
  ('0000000d-0000-0000-0000-000000000004','0000000c-0000-0000-0000-000000000001','Same cover','https://p.supabase.co/storage/v1/object/public/videos/u/4.mp4','https://p.supabase.co/storage/v1/object/public/images/u/2.jpg','legacy');
SET LOCAL ROLE service_role;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.moderation_files_to_delete(10)) <> 1 THEN RAISE EXCEPTION 'Rejected video not queued for file deletion'; END IF;
  IF (SELECT jsonb_array_length(files) FROM public.moderation_files_to_delete(10)) <> 2 THEN RAISE EXCEPTION 'Shared cover should be kept, video files listed'; END IF;
  IF (SELECT files::text FROM public.moderation_files_to_delete(10)) LIKE '%images/u/2.jpg%' THEN RAISE EXCEPTION 'Shared cover listed for deletion'; END IF;
  PERFORM public.record_moderation_file_deletion('0000000d-0000-0000-0000-000000000002', 'storage timeout');
  IF (SELECT count(*) FROM public.moderation_files_to_delete(10)) <> 1 THEN RAISE EXCEPTION 'Failed deletion should be retried'; END IF;
  PERFORM public.record_moderation_file_deletion('0000000d-0000-0000-0000-000000000002');
  IF EXISTS (SELECT 1 FROM public.moderation_files_to_delete(10)) THEN RAISE EXCEPTION 'Deleted files still queued'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.moderation_files_to_delete(10);
    RAISE EXCEPTION 'TEST FAILED: app users can list files to delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
