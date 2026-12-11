-- Push notifications for social activity, sales, bookings and event updates.
--
-- Every notification goes through public.queue_notification(), which respects the
-- recipient's preferences, never notifies people about their own actions, and uses a
-- dedupe key so repeated actions (like / unlike / like) do not send the same push twice.
-- The rows land in push_outbox; the deliver-push function sends them to phones via Expo.
--
-- Users:      new follower, message, like, comment, reply, rating, payment completed,
--             reservation confirmed / declined / cancelled.
-- Businesses: sale (tickets sold, table booked, drinks sold), new reservation request,
--             likes, comments, replies, ratings and follows on their content.
-- Ticket holders: every change to their event (time, venue, name, details, cancellation),
--             new videos for the event, and announcements posted by the organiser.

-- ---------------------------------------------------------------- outbox and preferences
alter table public.push_outbox
  add column if not exists category text,
  add column if not exists dedupe_key text;
create unique index if not exists push_outbox_dedupe on public.push_outbox (dedupe_key) where dedupe_key is not null;
create index if not exists push_outbox_due on public.push_outbox (created_at) where delivered_at is null;

create table public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  social boolean not null default true,         -- follows, likes, comments, replies, ratings
  messages boolean not null default true,       -- direct and group messages
  purchases boolean not null default true,      -- payment completed, reservation updates
  sales boolean not null default true,          -- business: sales, bookings, reservation requests
  event_updates boolean not null default true,  -- changes, videos and announcements for events you have tickets for
  updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from anon;
grant select, insert, update on public.notification_preferences to authenticated;
create policy notification_preferences_own on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create function public.notification_allowed(recipient uuid, category text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case category
      when 'social' then p.social when 'messages' then p.messages when 'purchases' then p.purchases
      when 'sales' then p.sales when 'event_updates' then p.event_updates else true end
      from public.notification_preferences p where p.user_id = recipient), true);
$$;

create function public.queue_notification(
  recipient uuid, category text, title text, body text, payload jsonb,
  dedupe text default null, actor uuid default null
) returns boolean language plpgsql security definer set search_path = public as $$
-- Returns true when a push was queued.
begin
  if recipient is null or recipient is not distinct from actor then return false; end if;
  if not exists (select 1 from auth.users where id = recipient) then return false; end if;
  if not public.notification_allowed(recipient, category) then return false; end if;
  insert into public.push_outbox (user_id, title, body, data, category, dedupe_key)
  values (recipient, left(coalesce(nullif(btrim(title), ''), '60seconds'), 100), left(coalesce(nullif(btrim(body), ''), ' '), 240),
          coalesce(payload, '{}'::jsonb) || jsonb_build_object('category', category), category, dedupe)
  on conflict (dedupe_key) where dedupe_key is not null do nothing;
  return found;
end $$;

-- "Ada Obi", or "@ada", or "Someone".
create function public.notification_name(person uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(btrim(full_name), ''), '@' || nullif(btrim(username), '')) from public.profiles where id = person), 'Someone');
$$;
create function public.notification_quote(value text, max_length integer default 60) returns text
language sql immutable as $$
  select case when value is null or btrim(value) = '' then ''
              when length(btrim(value)) > max_length then '“' || left(btrim(value), max_length - 1) || '…”'
              else '“' || btrim(value) || '”' end;
$$;

-- Times in the venue's or organiser's own time zone, from their profile country.
create function public.notification_time(at_time timestamptz, place_owner uuid) returns text
language sql stable security definer set search_path = public as $$
  with z as (
    select case upper(coalesce(country_code, ''))
      when 'NG' then 'Africa/Lagos' when 'GH' then 'Africa/Accra' when 'KE' then 'Africa/Nairobi'
      when 'ZA' then 'Africa/Johannesburg' when 'CI' then 'Africa/Abidjan' when 'CH' then 'Europe/Zurich'
      when 'GB' then 'Europe/London' when 'DE' then 'Europe/Berlin' when 'FR' then 'Europe/Paris'
      when 'NL' then 'Europe/Amsterdam' when 'ES' then 'Europe/Madrid' when 'IT' then 'Europe/Rome'
      when 'BE' then 'Europe/Brussels' when 'AT' then 'Europe/Vienna' when 'IE' then 'Europe/Dublin'
      when 'PT' then 'Europe/Lisbon' when 'AE' then 'Asia/Dubai' when 'US' then 'America/New_York'
      when 'CA' then 'America/Toronto' when 'BR' then 'America/Sao_Paulo' when 'MX' then 'America/Mexico_City'
      else null end as zone
      from public.profiles where id = place_owner
  )
  select case when at_time is null then 'a new time'
              when (select zone from z) is null then to_char(at_time at time zone 'UTC', 'Dy DD Mon, HH24:MI') || ' UTC'
              else to_char(at_time at time zone (select zone from z), 'Dy DD Mon, HH24:MI') end;
$$;

-- ---------------------------------------------------------------- follows and messages
create or replace function public.enqueue_social_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare recipient uuid; actor uuid;
begin
  if tg_table_name = 'follows' then
    perform public.queue_notification(new.following_id, 'social', 'New follower',
      public.notification_name(new.follower_id) || ' started following you',
      jsonb_build_object('kind', 'follower', 'userId', new.follower_id),
      'follow:' || new.follower_id || ':' || new.following_id, new.follower_id);
    return new;
  end if;
  actor := new.sender_id;
  select case when user1_id = actor then user2_id else user1_id end into recipient
    from public.chats where id = new.chat_id and actor in (user1_id, user2_id);
  perform public.queue_notification(recipient, 'messages', public.notification_name(actor),
    coalesce(nullif(left(btrim(new.content), 120), ''), case new.message_type when 'video' then 'Shared a video' when 'event' then 'Shared an event' else 'Sent you a message' end),
    jsonb_build_object('kind', 'message', 'chatType', 'direct', 'chatId', new.chat_id, 'otherUserId', actor),
    'message:' || new.id, actor);
  return new;
end $$;

create or replace function public.enqueue_group_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare member record; group_name text;
begin
  select name into group_name from public.group_chats where id = new.group_chat_id;
  for member in select user_id from public.group_chat_members where group_chat_id = new.group_chat_id and user_id <> new.sender_id loop
    perform public.queue_notification(member.user_id, 'messages', coalesce(group_name, 'Group message'),
      public.notification_name(new.sender_id) || ': ' || coalesce(nullif(left(btrim(new.text), 110), ''), case new.message_type when 'video' then 'shared a video' when 'event' then 'shared an event' else 'sent a message' end),
      jsonb_build_object('kind', 'message', 'chatType', 'group', 'chatId', new.group_chat_id),
      'group-message:' || new.id || ':' || member.user_id, new.sender_id);
  end loop;
  return new;
end $$;

-- ---------------------------------------------------------------- likes, comments, ratings
create function public.notify_video_like() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.videos;
begin
  select * into v from public.videos where id = new.video_id;
  if not found then return new; end if;
  perform public.queue_notification(v.user_id, 'social', 'New like',
    public.notification_name(new.user_id) || ' liked your video ' || public.notification_quote(v.title, 50),
    jsonb_build_object('kind', 'video', 'videoId', v.id),
    'like:' || v.id || ':' || new.user_id, new.user_id);
  return new;
end $$;
create trigger notify_video_like after insert on public.video_likes
  for each row execute function public.notify_video_like();

create function public.notify_video_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.videos; parent_author uuid; who text;
begin
  if coalesce(new.is_hidden, false) then return new; end if;
  select * into v from public.videos where id = new.video_id;
  if not found then return new; end if;
  who := public.notification_name(new.user_id);
  if new.parent_id is not null then
    select user_id into parent_author from public.video_comments where id = new.parent_id;
    perform public.queue_notification(parent_author, 'social', 'New reply',
      who || ' replied: ' || public.notification_quote(new.text, 120),
      jsonb_build_object('kind', 'comments', 'videoId', v.id, 'commentId', new.id),
      'reply:' || new.id || ':' || parent_author, new.user_id);
  end if;
  if parent_author is distinct from v.user_id then
    perform public.queue_notification(v.user_id, 'social', 'New comment',
      who || (case when new.parent_id is null then ' commented' else ' replied' end) || ' on ' || public.notification_quote(v.title, 40)
        || ': ' || public.notification_quote(new.text, 100),
      jsonb_build_object('kind', 'comments', 'videoId', v.id, 'commentId', new.id),
      'comment:' || new.id || ':' || v.user_id, new.user_id);
  end if;
  return new;
end $$;
create trigger notify_video_comment after insert on public.video_comments
  for each row execute function public.notify_video_comment();

create function public.notify_video_rating() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.videos;
begin
  if coalesce(new.is_hidden, false) then return new; end if;
  if tg_op = 'UPDATE' and new.rating is not distinct from old.rating then return new; end if;
  select * into v from public.videos where id = new.video_id;
  if not found then return new; end if;
  perform public.queue_notification(v.user_id, 'social', 'New rating',
    public.notification_name(new.user_id) || ' rated ' || public.notification_quote(v.title, 50) || ' '
      || repeat('★', new.rating) || repeat('☆', 5 - new.rating),
    jsonb_build_object('kind', 'video', 'videoId', v.id),
    'rating:' || v.id || ':' || new.user_id || ':' || new.rating, new.user_id);
  return new;
end $$;
create trigger notify_video_rating after insert or update of rating on public.video_ratings
  for each row execute function public.notify_video_rating();

-- ---------------------------------------------------------------- sales and payments
-- "2× VIP Table, 1× Hennessy +2 more"
create function public.notification_items(items jsonb) returns text
language sql immutable as $$
  with lines as (
    select coalesce(nullif(item->>'quantity', '')::numeric, 1)::int as qty, coalesce(nullif(item->>'name', ''), item->>'type', 'item') as name, n
      from jsonb_array_elements(case when jsonb_typeof(items) = 'array' then items else '[]'::jsonb end) with ordinality as t(item, n)
  )
  select case when count(*) = 0 then null
              else string_agg(qty || '× ' || name, ', ' order by n) filter (where n <= 3)
                   || case when count(*) > 3 then ' +' || (count(*) - 3) || ' more' else '' end end
    from lines;
$$;

create function public.notify_order_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare summary text; amount text; kinds text[]; title text;
begin
  if new.payment_status <> 'paid' or (tg_op = 'UPDATE' and old.payment_status = 'paid') then return new; end if;
  summary := public.notification_items(new.items);
  amount := upper(coalesce(new.currency, '')) || ' ' || to_char(coalesce(new.total_amount, 0), 'FM999,999,999,990.00');
  select array_agg(distinct item->>'type') into kinds
    from jsonb_array_elements(case when jsonb_typeof(new.items) = 'array' then new.items else '[]'::jsonb end) item;
  title := case when 'table' = any(kinds) then 'Table booked' when 'ticket' = any(kinds) then 'Tickets sold' else 'New sale' end;

  perform public.queue_notification(new.business_id, 'sales', title,
    coalesce(case when new.user_id is null then 'A guest' else public.notification_name(new.user_id) end, 'A guest')
      || ' · ' || coalesce(summary, 'Order ' || new.order_number) || ' · ' || amount,
    jsonb_build_object('kind', 'sale', 'orderId', new.id),
    'sale:' || new.id, new.user_id);

  -- The checkout flow already sends the buyer a "Purchase completed" push for some orders.
  if new.user_id is not null and not exists (
       select 1 from public.push_outbox where user_id = new.user_id and data->>'kind' = 'order' and data->>'orderId' = new.id::text) then
    perform public.queue_notification(new.user_id, 'purchases', 'Payment completed',
      'Order ' || new.order_number || coalesce(': ' || summary, '') || ' · ' || amount || '. Your tickets and receipts are in the app.',
      jsonb_build_object('kind', 'order', 'orderId', new.id),
      'paid:' || new.id, null);
  end if;
  return new;
end $$;
-- Named to run after consume_order_voucher, which may already have notified the buyer.
create trigger zz_notify_order_paid after insert or update of payment_status on public.orders
  for each row execute function public.notify_order_paid();

-- ---------------------------------------------------------------- venue table reservations
create function public.notify_table_reservation() returns trigger
language plpgsql security definer set search_path = public as $$
declare venue_name text; when_text text;
begin
  when_text := public.notification_time(new.starts_at, new.venue_id);
  if tg_op = 'INSERT' then
    -- Paid reservations come with an order, which sends "Table booked".
    if new.order_id is null then
      perform public.queue_notification(new.venue_id, 'sales', 'New table reservation',
        coalesce(nullif(btrim(new.guest_name), ''), public.notification_name(new.guest_id)) || ' · '
          || coalesce(nullif(btrim(new.table_name), ''), 'table') || ' · party of ' || new.party_size || ' · ' || when_text,
        jsonb_build_object('kind', 'reservation', 'role', 'business', 'reservationId', new.id),
        'reservation:' || new.id, new.guest_id);
    end if;
    return new;
  end if;
  if new.status is distinct from old.status and new.status::text in ('confirmed', 'declined', 'cancelled') then
    select coalesce(nullif(btrim(full_name), ''), '@' || username, 'the venue') into venue_name from public.profiles where id = new.venue_id;
    perform public.queue_notification(new.guest_id, 'purchases',
      case new.status::text when 'confirmed' then 'Reservation confirmed' when 'declined' then 'Reservation declined' else 'Reservation cancelled' end,
      'Your table at ' || coalesce(venue_name, 'the venue') || ' on ' || when_text || ' is ' || new.status::text || '.',
      jsonb_build_object('kind', 'reservation', 'role', 'guest', 'reservationId', new.id),
      'reservation-status:' || new.id || ':' || new.status::text, new.venue_id);
  end if;
  return new;
end $$;
create trigger notify_table_reservation after insert or update of status on public.table_reservations
  for each row execute function public.notify_table_reservation();

-- ---------------------------------------------------------------- event updates for ticket holders
-- Everyone with a ticket, product or table for the event (signed-in buyers; guests have no app).
create function public.event_ticket_holders(event_key uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct holder from (
    select r.buyer_id as holder from public.ticket_receipts r
     where r.event_id = event_key and r.buyer_id is not null and coalesce(r.is_active, true)
    union
    select o.user_id from public.orders o
     where o.event_id = event_key and o.user_id is not null and o.payment_status = 'paid'
  ) h;
$$;
revoke all on function public.event_ticket_holders(uuid) from public, anon, authenticated;

create function public.notify_event_holders(event_key uuid, title text, body text, extra jsonb, dedupe_prefix text)
returns integer language plpgsql security definer set search_path = public as $$
declare e public.events; holder uuid; sent integer := 0;
begin
  select * into e from public.events where id = event_key;
  if not found then return 0; end if;
  for holder in select * from public.event_ticket_holders(event_key) loop
    continue when holder = e.user_id or holder is not distinct from e.business_id;
    if public.queue_notification(holder, 'event_updates', title, body,
         jsonb_build_object('kind', 'event', 'eventId', e.id, 'videoId', e.video_id) || coalesce(extra, '{}'::jsonb),
         dedupe_prefix || ':' || holder, coalesce(e.business_id, e.user_id)) then
      sent := sent + 1;
    end if;
  end loop;
  return sent;
end $$;
revoke all on function public.notify_event_holders(uuid, text, text, jsonb, text) from public, anon, authenticated;

create function public.notify_event_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare changes text[] := '{}'; name text := coalesce(nullif(btrim(new.event_name), ''), 'Your event');
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    perform public.notify_event_holders(new.id, name || ' is cancelled',
      'The organiser cancelled this event. Check the app for details about your tickets.', null, 'event-cancelled:' || new.id);
    return new;
  end if;
  if new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date then changes := array_append(changes, 'new date and time'); end if;
  if new.location_name is distinct from old.location_name or new.location_address is distinct from old.location_address
     or new.location_city is distinct from old.location_city then changes := array_append(changes, 'new venue'); end if;
  if new.event_name is distinct from old.event_name then changes := array_append(changes, 'new name'); end if;
  if new.description is distinct from old.description or new.image_url is distinct from old.image_url then changes := array_append(changes, 'updated details'); end if;
  if cardinality(changes) = 0 then return new; end if;
  -- Edits made within the same 10 minutes are sent as one update.
  perform public.notify_event_holders(new.id, name || ' was updated',
    upper(left(array_to_string(changes, ', '), 1)) || substr(array_to_string(changes, ', '), 2)
      || case when 'new date and time' = any(changes) then ': ' || public.notification_time(new.start_date, coalesce(new.business_id, new.user_id)) else '' end
      || '. Tap to see the event.',
    jsonb_build_object('changes', to_jsonb(changes)),
    'event-update:' || new.id || ':' || to_char(date_trunc('hour', now()) + floor(extract(minute from now()) / 10) * interval '10 minutes', 'YYYYMMDDHH24MI'));
  return new;
end $$;
create trigger notify_event_changed after update on public.events
  for each row execute function public.notify_event_changed();

-- A new video for the event, once moderation has published it.
create function public.notify_event_video() returns trigger
language plpgsql security definer set search_path = public as $$
declare event_name text;
begin
  if new.event_id is null or new.moderation_status not in ('approved', 'legacy') then return new; end if;
  if tg_op = 'UPDATE' and old.moderation_status in ('approved', 'legacy') and old.event_id is not distinct from new.event_id then return new; end if;
  select e.event_name into event_name from public.events e where e.id = new.event_id;
  if exists (select 1 from public.events e where e.id = new.event_id and e.video_id = new.id) then return new; end if; -- the event's own launch video
  perform public.notify_event_holders(new.event_id, coalesce(nullif(btrim(event_name), ''), 'Your event') || ': new video',
    coalesce(nullif(btrim(new.title), ''), 'A new video was added.'),
    jsonb_build_object('newVideoId', new.id), 'event-video:' || new.id);
  return new;
end $$;
create trigger notify_event_video after insert or update of moderation_status, event_id on public.videos
  for each row execute function public.notify_event_video();

-- Announcements posted by the organiser.
create table public.event_announcements (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  message text not null check (char_length(btrim(message)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index event_announcements_event on public.event_announcements (event_id, created_at desc);
alter table public.event_announcements enable row level security;
revoke all on public.event_announcements from anon, authenticated;

create function public.post_event_announcement(event_key uuid, message text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.events; announcement public.event_announcements; sent integer;
begin
  select * into e from public.events where id = event_key;
  if not found or auth.uid() is null or auth.uid() not in (e.user_id, coalesce(e.business_id, e.user_id)) then
    raise exception 'Only the organiser can post announcements for this event' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(message, ''))) not between 1 and 500 then
    raise exception 'Write between 1 and 500 characters' using errcode = '22023';
  end if;
  if (select count(*) from public.event_announcements where event_id = event_key and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'You can post up to 5 announcements an hour for an event' using errcode = '54000';
  end if;
  insert into public.event_announcements (event_id, author_id, message) values (event_key, auth.uid(), btrim(message)) returning * into announcement;
  sent := public.notify_event_holders(event_key, coalesce(nullif(btrim(e.event_name), ''), 'Your event') || ': announcement',
    left(announcement.message, 200), jsonb_build_object('announcementId', announcement.id), 'event-announcement:' || announcement.id);
  return jsonb_build_object('id', announcement.id, 'createdAt', announcement.created_at, 'notified', sent);
end $$;
revoke all on function public.post_event_announcement(uuid, text) from public, anon;
grant execute on function public.post_event_announcement(uuid, text) to authenticated;

-- Announcements are for the organiser and people with tickets.
create function public.event_announcements_for(event_key uuid) returns table (id uuid, message text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, a.message, a.created_at from public.event_announcements a
    join public.events e on e.id = a.event_id
   where a.event_id = event_key and auth.uid() is not null
     and (auth.uid() in (e.user_id, coalesce(e.business_id, e.user_id))
          or auth.uid() in (select * from public.event_ticket_holders(event_key)))
   order by a.created_at desc limit 50;
$$;
revoke all on function public.event_announcements_for(uuid) from public, anon;
grant execute on function public.event_announcements_for(uuid) to authenticated;

-- ---------------------------------------------------------------- delivery
-- Claims a batch for deliver-push; SKIP LOCKED lets two runs work side by side safely.
create function public.claim_push_jobs(batch_size integer default 500) returns setof public.push_outbox
language sql security definer set search_path = public as $$
  update public.push_outbox set attempts = attempts + 1, claimed_until = now() + interval '2 minutes'
   where id in (
     select id from public.push_outbox
      where delivered_at is null and attempts < 10 and (claimed_until is null or claimed_until < now())
        and created_at > now() - interval '2 days'
      order by created_at
      limit least(greatest(coalesce(batch_size, 500), 1), 1000)
      for update skip locked)
  returning *;
$$;

revoke all on function public.notification_allowed(uuid, text) from public, anon, authenticated;
revoke all on function public.queue_notification(uuid, text, text, text, jsonb, text, uuid) from public, anon, authenticated;
revoke all on function public.notification_name(uuid) from public, anon, authenticated;
revoke all on function public.notification_time(timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.claim_push_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_push_jobs(integer) to service_role;
revoke all on function public.notify_video_like() from public, anon, authenticated;
revoke all on function public.notify_video_comment() from public, anon, authenticated;
revoke all on function public.notify_video_rating() from public, anon, authenticated;
revoke all on function public.notify_order_paid() from public, anon, authenticated;
revoke all on function public.notify_table_reservation() from public, anon, authenticated;
revoke all on function public.notify_event_changed() from public, anon, authenticated;
revoke all on function public.notify_event_video() from public, anon, authenticated;

-- Deliver every minute instead of every two, so a like or a sale reaches the phone quickly.
-- The job was created by hand with its Vault secret; only its schedule changes here.
do $$
begin
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job where jobname = '60seconds-checkout-push-delivery') then
    perform cron.alter_job((select jobid from cron.job where jobname = '60seconds-checkout-push-delivery'), schedule => '* * * * *');
  end if;
exception when others then
  raise notice 'Push delivery schedule left unchanged: %', sqlerrm;
end $$;
