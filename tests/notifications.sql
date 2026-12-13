-- Push notifications: who is notified, for what, in which words, and never twice.
\set ON_ERROR_STOP on
BEGIN;
-- These checks cover moderation itself, so switch it on for this transaction (it ships paused).
UPDATE public.app_feature_flags SET enabled = true WHERE name = 'video_moderation';
SET LOCAL timezone = 'UTC';
-- Payment verification and wallet ledger are covered by their own tests.
ALTER TABLE public.orders DISABLE TRIGGER guard_verified_order_transition;
ALTER TABLE public.orders DISABLE TRIGGER orders_ensure_owner_ledger;

INSERT INTO auth.users(id,email) VALUES
  ('0000000e-0000-0000-0000-000000000001','fan@example.test'),
  ('0000000e-0000-0000-0000-000000000002','club@example.test'),
  ('0000000e-0000-0000-0000-000000000003','ada@example.test'),
  ('0000000e-0000-0000-0000-000000000004','holder@example.test'),
  ('0000000e-0000-0000-0000-000000000005','quiet@example.test');
INSERT INTO public.profiles(id,email,user_type,username,full_name,country_code) VALUES
  ('0000000e-0000-0000-0000-000000000001','fan@example.test','private','fan',null,'NG'),
  ('0000000e-0000-0000-0000-000000000002','club@example.test','business','club_lagos','Club Lagos','NG'),
  ('0000000e-0000-0000-0000-000000000003','ada@example.test','private','ada','Ada Obi','NG'),
  ('0000000e-0000-0000-0000-000000000004','holder@example.test','private','holder','Tolu','NG'),
  ('0000000e-0000-0000-0000-000000000005','quiet@example.test','private','quiet',null,'CH');
INSERT INTO public.videos(id,user_id,title,video_url,moderation_status) VALUES
  ('0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002','Friday Night Live','v/1.mp4','approved');
INSERT INTO public.events(id,user_id,business_id,video_id,event_name,start_date,location_name,status) VALUES
  ('00000010-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002','0000000e-0000-0000-0000-000000000002',
   '0000000f-0000-0000-0000-000000000001','Friday Night Live','2026-12-18 21:00+00','Quilox','published');

CREATE TEMP VIEW pushes AS SELECT user_id, category, title, body, data, dedupe_key FROM public.push_outbox;

-- 1. Social: follow, like, comment, reply, rating go to the owner, never to the actor.
INSERT INTO public.follows(follower_id,following_id) VALUES ('0000000e-0000-0000-0000-000000000003','0000000e-0000-0000-0000-000000000002');
INSERT INTO public.video_likes(video_id,user_id) VALUES ('0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000003');
INSERT INTO public.video_likes(video_id,user_id) VALUES ('0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002'); -- own like
DELETE FROM public.video_likes WHERE user_id='0000000e-0000-0000-0000-000000000003';
INSERT INTO public.video_likes(video_id,user_id) VALUES ('0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000003'); -- like again
INSERT INTO public.video_comments(id,video_id,user_id,text) VALUES
  ('00000011-0000-0000-0000-000000000001','0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000003','Best night in Lagos!');
INSERT INTO public.video_comments(id,video_id,user_id,parent_id,text) VALUES
  ('00000011-0000-0000-0000-000000000002','0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000001','00000011-0000-0000-0000-000000000001','Agreed, see you Friday');
INSERT INTO public.video_comments(id,video_id,user_id,parent_id,text) VALUES
  ('00000011-0000-0000-0000-000000000003','0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002','00000011-0000-0000-0000-000000000001','Thank you Ada!');
INSERT INTO public.video_ratings(video_id,user_id,rating) VALUES ('0000000f-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000003',4);
UPDATE public.video_ratings SET rating = 4 WHERE user_id='0000000e-0000-0000-0000-000000000003';  -- unchanged: no new push
UPDATE public.video_ratings SET rating = 5 WHERE user_id='0000000e-0000-0000-0000-000000000003';
DO $$ DECLARE club uuid := '0000000e-0000-0000-0000-000000000002'; ada uuid := '0000000e-0000-0000-0000-000000000003'; BEGIN
  IF (SELECT body FROM pushes WHERE user_id=club AND title='New follower') <> 'Ada Obi started following you' THEN RAISE EXCEPTION 'Follow push wrong'; END IF;
  IF (SELECT count(*) FROM pushes WHERE user_id=club AND title='New like') <> 1 THEN RAISE EXCEPTION 'Like should notify once, not on re-like or own like'; END IF;
  IF (SELECT body FROM pushes WHERE user_id=club AND title='New like') <> 'Ada Obi liked your video “Friday Night Live”' THEN RAISE EXCEPTION 'Like text wrong'; END IF;
  IF (SELECT body FROM pushes WHERE user_id=club AND title='New comment' AND data->>'commentId'='00000011-0000-0000-0000-000000000001')
     <> 'Ada Obi commented on “Friday Night Live”: “Best night in Lagos!”' THEN RAISE EXCEPTION 'Comment text wrong'; END IF;
  -- The fan replied to Ada: Ada gets a reply, the owner gets a comment notice.
  IF (SELECT body FROM pushes WHERE user_id=ada AND title='New reply' AND data->>'commentId'='00000011-0000-0000-0000-000000000002')
     <> '@fan replied: “Agreed, see you Friday”' THEN RAISE EXCEPTION 'Reply text wrong: %', (SELECT body FROM pushes WHERE user_id=ada AND title='New reply' LIMIT 1); END IF;
  IF NOT EXISTS (SELECT 1 FROM pushes WHERE user_id=club AND data->>'commentId'='00000011-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Owner not told about reply'; END IF;
  -- The owner replied to Ada: Ada is told, the owner is not told about their own reply.
  IF NOT EXISTS (SELECT 1 FROM pushes WHERE user_id=ada AND data->>'commentId'='00000011-0000-0000-0000-000000000003') THEN RAISE EXCEPTION 'Owner reply not sent'; END IF;
  IF EXISTS (SELECT 1 FROM pushes WHERE user_id=club AND data->>'commentId'='00000011-0000-0000-0000-000000000003') THEN RAISE EXCEPTION 'Owner told about own reply'; END IF;
  IF (SELECT string_agg(body, ' | ' ORDER BY dedupe_key) FROM pushes WHERE user_id=club AND title='New rating')
     <> 'Ada Obi rated “Friday Night Live” ★★★★☆ | Ada Obi rated “Friday Night Live” ★★★★★' THEN RAISE EXCEPTION 'Ratings wrong'; END IF;
  IF EXISTS (SELECT 1 FROM pushes WHERE data->>'category' IS NULL OR category IS NULL) THEN RAISE EXCEPTION 'Category missing'; END IF;
END $$;

-- 2. Messages carry a preview.
INSERT INTO public.chats(id,user1_id,user2_id) VALUES ('00000012-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000003','0000000e-0000-0000-0000-000000000001');
INSERT INTO public.messages(chat_id,sender_id,content) VALUES ('00000012-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000003','Table for 6 on Friday?');
DO $$ BEGIN
  IF (SELECT title || ': ' || body FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000001' AND category='messages') <> 'Ada Obi: Table for 6 on Friday?' THEN
    RAISE EXCEPTION 'Message push wrong'; END IF;
END $$;

-- 3. Sales: the business hears about the sale, the buyer about the payment.
INSERT INTO public.orders(id,user_id,business_id,event_id,order_number,items,subtotal,total_amount,currency,status,payment_status) VALUES
  ('00000013-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000004','0000000e-0000-0000-0000-000000000002','00000010-0000-0000-0000-000000000001','ORD-1',
   '[{"type":"table","name":"VIP Table","quantity":1,"price":500000},{"type":"product","name":"Hennessy","quantity":2,"price":10000}]',520000,520000,'ngn','pending','pending'),
  ('00000013-0000-0000-0000-000000000002',null,'0000000e-0000-0000-0000-000000000002','00000010-0000-0000-0000-000000000001','ORD-2',
   '[{"type":"ticket","name":"Early bird","quantity":2,"price":15000}]',30000,30000,'NGN','pending','pending');
UPDATE public.orders SET payment_status='paid' WHERE id IN ('00000013-0000-0000-0000-000000000001','00000013-0000-0000-0000-000000000002');
UPDATE public.orders SET payment_status='paid', notes='again' WHERE id='00000013-0000-0000-0000-000000000001';
DO $$ DECLARE club uuid := '0000000e-0000-0000-0000-000000000002'; holder uuid := '0000000e-0000-0000-0000-000000000004'; BEGIN
  IF (SELECT title || ' — ' || body FROM pushes WHERE user_id=club AND data->>'orderId'='00000013-0000-0000-0000-000000000001')
     <> 'Table booked — Tolu · 1× VIP Table, 2× Hennessy · NGN 520,000.00' THEN
    RAISE EXCEPTION 'Table sale text wrong: %', (SELECT title || ' — ' || body FROM pushes WHERE user_id=club AND data->>'orderId'='00000013-0000-0000-0000-000000000001'); END IF;
  IF (SELECT title || ' — ' || body FROM pushes WHERE user_id=club AND data->>'orderId'='00000013-0000-0000-0000-000000000002')
     <> 'Tickets sold — A guest · 2× Early bird · NGN 30,000.00' THEN RAISE EXCEPTION 'Guest ticket sale wrong'; END IF;
  IF (SELECT count(*) FROM pushes WHERE user_id=holder AND title='Payment completed') <> 1 THEN RAISE EXCEPTION 'Buyer payment push missing or repeated'; END IF;
  IF (SELECT count(*) FROM pushes WHERE category='sales') <> 2 THEN RAISE EXCEPTION 'Sales notified more than once'; END IF;
END $$;

-- 4. Reservations: a request reaches the venue, the decision reaches the guest, in the venue's time zone.
INSERT INTO public.venue_tables(id,venue_id,name,max_guests) VALUES ('00000014-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002','Booth 3',8);
INSERT INTO public.table_reservations(id,table_id,venue_id,guest_id,party_size,starts_at,ends_at,status,table_name) VALUES
  ('00000015-0000-0000-0000-000000000001','00000014-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002','0000000e-0000-0000-0000-000000000003',6,
   '2026-12-19 22:00+00','2026-12-20 02:00+00','pending','Booth 3');
UPDATE public.table_reservations SET status='confirmed' WHERE id='00000015-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT body FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000002' AND title='New table reservation')
     <> 'Ada Obi · Booth 3 · party of 6 · Sat 19 Dec, 23:00' THEN
    RAISE EXCEPTION 'Reservation request wrong: %', (SELECT body FROM pushes WHERE title='New table reservation'); END IF;
  IF (SELECT body FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000003' AND title='Reservation confirmed')
     <> 'Your table at Club Lagos on Sat 19 Dec, 23:00 is confirmed.' THEN RAISE EXCEPTION 'Reservation decision wrong'; END IF;
END $$;

-- 5. Event updates reach ticket holders only (Tolu paid; the quiet user opted out after buying too).
INSERT INTO public.orders(id,user_id,business_id,event_id,order_number,items,subtotal,total_amount,currency,status,payment_status) VALUES
  ('00000013-0000-0000-0000-000000000003','0000000e-0000-0000-0000-000000000005','0000000e-0000-0000-0000-000000000002','00000010-0000-0000-0000-000000000001','ORD-3',
   '[{"type":"ticket","name":"Early bird","quantity":1,"price":15000}]',15000,15000,'NGN','pending','pending');
UPDATE public.orders SET payment_status='paid' WHERE id='00000013-0000-0000-0000-000000000003';
INSERT INTO public.notification_preferences(user_id,event_updates) VALUES ('0000000e-0000-0000-0000-000000000005',false);
UPDATE public.events SET start_date='2026-12-18 22:00+00', location_name='Quilox VIP' WHERE id='00000010-0000-0000-0000-000000000001';
UPDATE public.events SET description='Dress code: all black' WHERE id='00000010-0000-0000-0000-000000000001';   -- same 10 minutes: folded
UPDATE public.events SET updated_at=now() WHERE id='00000010-0000-0000-0000-000000000001';                     -- nothing visible changed
DO $$ DECLARE holder uuid := '0000000e-0000-0000-0000-000000000004'; BEGIN
  IF (SELECT count(*) FROM pushes WHERE user_id=holder AND category='event_updates') <> 1 THEN RAISE EXCEPTION 'Edits in one burst should be one push'; END IF;
  IF (SELECT title || ' — ' || body FROM pushes WHERE user_id=holder AND category='event_updates')
     <> 'Friday Night Live was updated — New date and time, new venue: Fri 18 Dec, 23:00. Tap to see the event.' THEN
    RAISE EXCEPTION 'Update text wrong: %', (SELECT title || ' — ' || body FROM pushes WHERE user_id=holder AND category='event_updates'); END IF;
  IF EXISTS (SELECT 1 FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000005' AND category='event_updates') THEN RAISE EXCEPTION 'Opt-out ignored'; END IF;
  IF EXISTS (SELECT 1 FROM pushes WHERE user_id IN ('0000000e-0000-0000-0000-000000000001','0000000e-0000-0000-0000-000000000002') AND category='event_updates') THEN
    RAISE EXCEPTION 'Non-holders or organiser told about event change'; END IF;
END $$;

-- A new event video is announced when moderation publishes it, not before.
INSERT INTO public.videos(id,user_id,title,video_url,event_id,moderation_status) VALUES
  ('0000000f-0000-0000-0000-000000000002','0000000e-0000-0000-0000-000000000002','Line-up reveal','v/2.mp4','00000010-0000-0000-0000-000000000001','pending');
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pushes WHERE data->>'newVideoId'='0000000f-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Pending video announced'; END IF; END $$;
UPDATE public.videos SET moderation_status='approved' WHERE id='0000000f-0000-0000-0000-000000000002';
UPDATE public.videos SET moderation_status='approved' WHERE id='0000000f-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT count(*) FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000004' AND data->>'newVideoId'='0000000f-0000-0000-0000-000000000002') <> 1 THEN
    RAISE EXCEPTION 'Event video push missing or repeated'; END IF;
  IF (SELECT title FROM pushes WHERE data->>'newVideoId'='0000000f-0000-0000-0000-000000000002') <> 'Friday Night Live: new video' THEN RAISE EXCEPTION 'Video push title wrong'; END IF;
END $$;

-- Announcements: only the organiser posts; holders and the organiser read; others cannot.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0000000e-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  BEGIN
    PERFORM public.post_event_announcement('00000010-0000-0000-0000-000000000001','Free drinks for everyone!');
    RAISE EXCEPTION 'TEST FAILED: non-organiser posted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','0000000e-0000-0000-0000-000000000002',true);
DO $$ DECLARE r jsonb; BEGIN
  r := public.post_event_announcement('00000010-0000-0000-0000-000000000001','  Doors open at 22:00. Bring your QR code.  ');
  IF (r->>'notified')::int <> 1 THEN RAISE EXCEPTION 'Announcement should reach 1 holder (other opted out): %', r; END IF;
  BEGIN
    PERFORM public.post_event_announcement('00000010-0000-0000-0000-000000000001','   ');
    RAISE EXCEPTION 'TEST FAILED: empty announcement';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT count(*) FROM public.event_announcements_for('00000010-0000-0000-0000-000000000001')) <> 1 THEN RAISE EXCEPTION 'Organiser cannot read'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','0000000e-0000-0000-0000-000000000004',true);
DO $$ BEGIN
  IF (SELECT message FROM public.event_announcements_for('00000010-0000-0000-0000-000000000001')) <> 'Doors open at 22:00. Bring your QR code.' THEN RAISE EXCEPTION 'Holder cannot read'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','0000000e-0000-0000-0000-000000000001',true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.event_announcements_for('00000010-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'Non-holder read announcements'; END IF;
  BEGIN
    PERFORM 1 FROM public.push_outbox;
    RAISE EXCEPTION 'TEST FAILED: app users can read the outbox';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.queue_notification('0000000e-0000-0000-0000-000000000002','sales','Fake','Fake sale','{}');
    RAISE EXCEPTION 'TEST FAILED: app users can queue pushes';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- Users manage their own preferences only.
INSERT INTO public.notification_preferences(user_id, social) VALUES ('0000000e-0000-0000-0000-000000000001', false);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.notification_preferences(user_id, sales) VALUES ('0000000e-0000-0000-0000-000000000002', false);
    RAISE EXCEPTION 'TEST FAILED: changed someone else''s preferences';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT title FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000004' AND data ? 'announcementId') <> 'Friday Night Live: announcement' THEN RAISE EXCEPTION 'Announcement push missing'; END IF;
END $$;
-- The fan turned social pushes off: a new follower does not notify them.
INSERT INTO public.follows(follower_id,following_id) VALUES ('0000000e-0000-0000-0000-000000000003','0000000e-0000-0000-0000-000000000001');
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000001' AND title='New follower') THEN RAISE EXCEPTION 'Social opt-out ignored'; END IF; END $$;

-- Cancelling always notifies, even straight after another update.
UPDATE public.events SET status='cancelled' WHERE id='00000010-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT title FROM pushes WHERE user_id='0000000e-0000-0000-0000-000000000004' AND dedupe_key LIKE 'event-cancelled:%') <> 'Friday Night Live is cancelled' THEN RAISE EXCEPTION 'Cancellation not sent'; END IF;
END $$;

-- 6. Delivery claims each job once.
SET LOCAL ROLE service_role;
DO $$ DECLARE first integer; second integer; BEGIN
  SELECT count(*) INTO first FROM public.claim_push_jobs(1000);
  SELECT count(*) INTO second FROM public.claim_push_jobs(1000);
  IF first = 0 OR second <> 0 THEN RAISE EXCEPTION 'Claiming wrong: % then %', first, second; END IF;
END $$;
RESET ROLE;
ROLLBACK;
