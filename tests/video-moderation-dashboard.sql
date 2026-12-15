-- Reviewing flagged videos in the Supabase Table Editor: watch link, approve, reject, file clean-up.
\set ON_ERROR_STOP on
BEGIN;
-- These checks cover moderation itself, so switch it on for this transaction (it ships paused).
UPDATE public.app_feature_flags SET enabled = true WHERE name = 'video_moderation';
INSERT INTO auth.users(id,email) VALUES
  ('0000000c-0000-0000-0000-000000000001','uploader-r@example.test'),
  ('0000000c-0000-0000-0000-000000000002','viewer-r@example.test');
INSERT INTO public.profiles(id,email,user_type,username) VALUES
  ('0000000c-0000-0000-0000-000000000001','uploader-r@example.test','business','club_r'),
  ('0000000c-0000-0000-0000-000000000002','viewer-r@example.test','private','viewer_r');

-- Three uploads from the app; the automatic check (or manual mode) flags all three.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
INSERT INTO public.videos(id,user_id,title,video_url,thumbnail_url,watermarked_video_url) VALUES
  ('0000000d-0000-0000-0000-000000000001','0000000c-0000-0000-0000-000000000001','Dark club set','https://p.supabase.co/storage/v1/object/public/videos/0000000c-0000-0000-0000-000000000001/1.mp4','https://p.supabase.co/storage/v1/object/public/images/thumbnails/0000000c-0000-0000-0000-000000000001_1.jpg',null),
  ('0000000d-0000-0000-0000-000000000002','0000000c-0000-0000-0000-000000000001','Street fight','https://p.supabase.co/storage/v1/object/public/videos/0000000c-0000-0000-0000-000000000001/2.mp4','https://p.supabase.co/storage/v1/object/public/images/thumbnails/0000000c-0000-0000-0000-000000000001_2.jpg','https://p.supabase.co/storage/v1/object/public/videos/0000000c-0000-0000-0000-000000000001/2-wm.mp4'),
  ('0000000d-0000-0000-0000-000000000003','0000000c-0000-0000-0000-000000000001','','0000000c-0000-0000-0000-000000000001/3.mp4',null,null);
RESET ROLE;
-- The worker runs with the service role, without an app user's claims.
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT public.record_video_moderation('0000000d-0000-0000-0000-000000000001',false,array['low_confidence'],'Too dark to tell',0.4,'test',6);
SELECT public.record_video_moderation('0000000d-0000-0000-0000-000000000002',false,array['violence'],'People fighting',0.95,'test',6);
SELECT public.record_video_moderation('0000000d-0000-0000-0000-000000000003',false,array['no_frames'],'Manual review',null,null,0);
-- The dashboard has no app user.
SELECT set_config('request.jwt.claim.role','',true);

-- 1. Each flagged row carries what an admin needs, including a link to watch.
DO $$ BEGIN
  IF (SELECT watch_video FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000001')
     <> 'https://p.supabase.co/storage/v1/object/public/videos/0000000c-0000-0000-0000-000000000001/1.mp4' THEN RAISE EXCEPTION 'Watch link missing'; END IF;
  IF (SELECT storage_file FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000001')
     <> 'videos / 0000000c-0000-0000-0000-000000000001/1.mp4' THEN RAISE EXCEPTION 'Storage location wrong: %', (SELECT storage_file FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000001'); END IF;
  IF (SELECT video_title||'|'||uploaded_by FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000001')
     <> 'Dark club set|@club_r · uploader-r@example.test' THEN RAISE EXCEPTION 'Title or uploader missing'; END IF;
  -- A bare stored path still gives something to find in Storage, and a placeholder title.
  IF (SELECT storage_file||'|'||video_title FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000003')
     <> 'videos / 0000000c-0000-0000-0000-000000000001/3.mp4|(untitled)' THEN RAISE EXCEPTION 'Bare path not handled'; END IF;
  IF (SELECT count(*) FROM public.flagged_videos_review WHERE status = 'flagged' AND watch_video IS NOT NULL) <> 3 THEN RAISE EXCEPTION 'Review view incomplete'; END IF;
END $$;

-- 2. Status is a dropdown of three values; anything else is refused.
DO $$ BEGIN
  BEGIN
    UPDATE public.flagged_videos SET status='approve' WHERE video_id='0000000d-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'TEST FAILED: unknown status accepted';
  EXCEPTION WHEN invalid_text_representation THEN NULL; END;
END $$;

-- 3. Approve in the Table Editor: released → in every feed.
UPDATE public.flagged_videos SET status='released', admin_note='Club lighting, fine' WHERE video_id='0000000d-0000-0000-0000-000000000001';
UPDATE public.flagged_videos SET status='released' WHERE video_id='0000000d-0000-0000-0000-000000000003';
-- 4. Reject in the Table Editor: removed → hidden everywhere, files queued for deletion.
UPDATE public.flagged_videos SET status='removed', admin_note='Violence' WHERE video_id='0000000d-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000001') <> 'approved' THEN RAISE EXCEPTION 'Approval did not publish'; END IF;
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') <> 'removed' THEN RAISE EXCEPTION 'Rejection did not remove'; END IF;
  IF (SELECT reviewed_at FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000002') IS NULL THEN RAISE EXCEPTION 'Review not stamped'; END IF;
  -- Released videos leave the flag list; rejected ones stay until their files are gone and as a record.
  IF EXISTS (SELECT 1 FROM public.flagged_videos WHERE status = 'released') THEN RAISE EXCEPTION 'Released rows still listed'; END IF;
  IF (SELECT count(*) FROM public.flagged_videos) <> 1 THEN RAISE EXCEPTION 'Only the rejected video should remain'; END IF;
  IF (SELECT string_agg(decision || ':' || coalesce(admin_note, ''), ',' ORDER BY video_id) FROM public.video_moderation_log)
     <> 'released:Club lighting, fine,removed:Violence,released:' THEN
    RAISE EXCEPTION 'Decisions not logged: %', (SELECT string_agg(decision || ':' || coalesce(admin_note, ''), ',' ORDER BY video_id) FROM public.video_moderation_log); END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000002',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.random_video_feed('seed',20,0) WHERE user_id='0000000c-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'Approved videos missing from the feed'; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Rejected video visible'; END IF;
  IF EXISTS (SELECT 1 FROM public.flagged_videos) THEN RAISE EXCEPTION 'Other users can read flags'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000001',true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Rejected video visible to uploader'; END IF;
  BEGIN
    UPDATE public.flagged_videos SET status='released' WHERE video_id='0000000d-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'TEST FAILED: uploader changed a decision';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- The uploader cannot undo it through the videos table either.
UPDATE public.videos SET moderation_status='approved' WHERE id='0000000d-0000-0000-0000-000000000002';
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true);
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000002') <> 'removed' THEN RAISE EXCEPTION 'Uploader undid a rejection'; END IF;
  -- A late automatic decision never overrides the admin.
  IF public.record_video_moderation('0000000d-0000-0000-0000-000000000001',false,array['other_unsafe'],'late',0.9,'test',1) <> 'approved' THEN RAISE EXCEPTION 'Late check overrode approval'; END IF;
END $$;

-- 4b. An approved video that is edited and flagged again comes back as a new row.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000c-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
UPDATE public.videos SET title='Dark club set (edit)' WHERE id='0000000d-0000-0000-0000-000000000001';
RESET ROLE;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT public.record_video_moderation('0000000d-0000-0000-0000-000000000001',false,array['violence'],'Fight after the edit',0.9,'test',6);
SELECT set_config('request.jwt.claim.role','',true);
DO $$ BEGIN
  IF (SELECT status::text || '|' || video_title FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000001') <> 'flagged|Dark club set (edit)' THEN
    RAISE EXCEPTION 'Re-flagged video not listed again'; END IF;
END $$;
-- An approved video can still be removed later with the SQL shortcut (it has no row until then).
SELECT public.remove_flagged_video('0000000d-0000-0000-0000-000000000003','Removed after complaint');
DO $$ BEGIN
  IF (SELECT moderation_status FROM public.videos WHERE id='0000000d-0000-0000-0000-000000000003') <> 'removed' THEN RAISE EXCEPTION 'Late removal failed'; END IF;
  IF (SELECT status::text FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000003') <> 'removed' THEN RAISE EXCEPTION 'Late removal not listed'; END IF;
END $$;
-- Put video 1 back as it was for the clean-up checks.
UPDATE public.flagged_videos SET status='released' WHERE video_id='0000000d-0000-0000-0000-000000000001';

-- 5. File clean-up: the uploader's files of the rejected video, never a file still in use.
INSERT INTO public.videos(id,user_id,title,video_url,thumbnail_url,moderation_status) VALUES
  ('0000000d-0000-0000-0000-000000000004','0000000c-0000-0000-0000-000000000001','Same cover','https://p.supabase.co/storage/v1/object/public/videos/0000000c-0000-0000-0000-000000000001/4.mp4','https://p.supabase.co/storage/v1/object/public/images/thumbnails/0000000c-0000-0000-0000-000000000001_2.jpg','legacy');
SET LOCAL ROLE service_role;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.moderation_files_to_delete(10)) <> 2 THEN RAISE EXCEPTION 'Rejected videos not queued'; END IF;
  IF (SELECT jsonb_array_length(files) FROM public.moderation_files_to_delete(10) WHERE video_id='0000000d-0000-0000-0000-000000000002') <> 2 THEN RAISE EXCEPTION 'Shared cover should be kept'; END IF;
  PERFORM public.record_moderation_file_deletion('0000000d-0000-0000-0000-000000000002', 'storage timeout');
  IF (SELECT count(*) FROM public.moderation_files_to_delete(10)) <> 2 THEN RAISE EXCEPTION 'Failed deletion should be retried'; END IF;
  PERFORM public.record_moderation_file_deletion('0000000d-0000-0000-0000-000000000002');
  PERFORM public.record_moderation_file_deletion('0000000d-0000-0000-0000-000000000003');
  IF EXISTS (SELECT 1 FROM public.moderation_files_to_delete(10)) THEN RAISE EXCEPTION 'Deleted files still queued'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT storage_deleted_at FROM public.flagged_videos WHERE video_id='0000000d-0000-0000-0000-000000000002') IS NULL THEN RAISE EXCEPTION 'Deletion time not shown'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.moderation_files_to_delete(10);
    RAISE EXCEPTION 'TEST FAILED: app users can list files to delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
