-- Automatic content moderation for uploaded videos.
--
-- Every new upload starts as 'pending' and is visible only to its uploader until
-- the moderate-video Edge Function approves it. Videos judged violent, political
-- or unrelated to nightlife become 'flagged': still visible to the uploader, hidden
-- from everyone else, and listed in public.flagged_videos for an admin to release
-- or remove from the Supabase dashboard.
--
-- Videos that existed before this migration are marked 'legacy': they stay public
-- until the backfill (scripts/moderate-existing-videos.mjs) has checked them.

alter table public.videos
  add column moderation_status text not null default 'legacy',
  add column moderation_categories text[],
  add column moderation_reason text,
  add column moderation_checked_at timestamptz,
  add column moderation_attempts integer not null default 0,
  add column moderation_claimed_at timestamptz,
  add column moderation_error text;
alter table public.videos alter column moderation_status set default 'pending';
alter table public.videos add constraint videos_moderation_status_check
  check (moderation_status in ('pending','approved','flagged','removed','legacy'));
create index videos_moderation_queue on public.videos (moderation_status, created_at)
  where moderation_status in ('pending','legacy');

-- App users can never choose their own moderation result. Inserts start pending,
-- and changing what a video shows or says sends it back for a fresh check.
create function public.guard_video_moderation() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') and coalesce(auth.role(),'') not in ('authenticated','anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.moderation_status := 'pending';
    new.moderation_categories := null;
    new.moderation_reason := null;
    new.moderation_checked_at := null;
    new.moderation_attempts := 0;
    new.moderation_claimed_at := null;
    new.moderation_error := null;
    return new;
  end if;
  new.moderation_status := old.moderation_status;
  new.moderation_categories := old.moderation_categories;
  new.moderation_reason := old.moderation_reason;
  new.moderation_checked_at := old.moderation_checked_at;
  new.moderation_attempts := old.moderation_attempts;
  new.moderation_claimed_at := old.moderation_claimed_at;
  new.moderation_error := old.moderation_error;
  if old.moderation_status <> 'removed' and (
       new.video_url is distinct from old.video_url
    or new.thumbnail_url is distinct from old.thumbnail_url
    or new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.event_name is distinct from old.event_name
    or new.hashtags is distinct from old.hashtags) then
    new.moderation_status := 'pending';
    new.moderation_attempts := 0;
    new.moderation_claimed_at := null;
    new.moderation_error := null;
  end if;
  return new;
end $$;
create trigger videos_guard_moderation before insert or update on public.videos
  for each row execute function public.guard_video_moderation();

-- Other users only see approved (or not-yet-checked legacy) videos. Uploaders keep
-- seeing their own pending and flagged videos, but not ones an admin removed.
drop policy videos_read on public.videos;
create policy videos_read on public.videos for select using (
  (is_public and status = 'published' and moderation_status in ('approved', 'legacy'))
  or (user_id = auth.uid() and moderation_status <> 'removed')
);

-- Flagged videos awaiting an admin decision. Admins change status in the
-- Supabase Table Editor (or call release_flagged_video / remove_flagged_video).
create table public.flagged_videos (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null unique references public.videos(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'flagged' check (status in ('flagged', 'released', 'removed')),
  categories text[] not null default '{}',
  reason text not null,
  confidence numeric(4,3),
  model text,
  frames_checked integer,
  flagged_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text,
  admin_note text
);
create index flagged_videos_open on public.flagged_videos (flagged_at) where status = 'flagged';
alter table public.flagged_videos enable row level security;
revoke all on public.flagged_videos from anon, authenticated;
grant select on public.flagged_videos to authenticated;
-- Uploaders may read why their own video was flagged; nobody else can read the list.
create policy flagged_videos_owner_read on public.flagged_videos for select to authenticated
  using (user_id = auth.uid());

create function public.stamp_flagged_video_review() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if new.status in ('released', 'removed') then
      new.reviewed_at := coalesce(new.reviewed_at, now());
      new.reviewed_by := coalesce(nullif(new.reviewed_by, ''), current_user);
    else
      new.reviewed_at := null;
      new.reviewed_by := null;
    end if;
  end if;
  return new;
end $$;
create trigger flagged_videos_stamp_review before update on public.flagged_videos
  for each row execute function public.stamp_flagged_video_review();

-- Keep the video's visibility in step with the admin's decision.
create function public.sync_flagged_video_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.videos
     set moderation_status = case new.status
           when 'released' then 'approved'
           when 'removed' then 'removed'
           else 'flagged' end,
         moderation_claimed_at = null
   where id = new.video_id;
  return new;
end $$;
revoke all on function public.sync_flagged_video_status() from public, anon, authenticated;
create trigger flagged_videos_sync_video after insert or update of status on public.flagged_videos
  for each row execute function public.sync_flagged_video_status();

-- Queue: the Edge Function claims work so the app trigger and the scheduled
-- sweep never check the same video twice at once.
create function public.claim_videos_for_moderation(
  video_key uuid default null,
  batch_size integer default 10,
  include_legacy boolean default false,
  min_pending_age interval default interval '0 minutes'
) returns table (
  id uuid, user_id uuid, title text, description text, event_name text, hashtags text[],
  location_name text, location_city text, thumbnail_url text, video_url text,
  moderation_status text, moderation_attempts integer, created_at timestamptz, moderation_claimed_at timestamptz
) language plpgsql security definer set search_path = public as $$
begin
  return query
  with picked as (
    select v.id from public.videos v
     where (video_key is null or v.id = video_key)
       and (v.moderation_status = 'pending' or (include_legacy and v.moderation_status = 'legacy'))
       and (v.moderation_claimed_at is null or v.moderation_claimed_at < now() - interval '5 minutes')
       and (video_key is not null or v.moderation_status = 'legacy' or v.created_at <= now() - min_pending_age)
     order by (v.moderation_status = 'pending') desc, v.created_at
     limit least(greatest(batch_size, 1), 50)
     for update skip locked
  )
  update public.videos v
     set moderation_claimed_at = now(), moderation_attempts = v.moderation_attempts + 1
    from picked where v.id = picked.id
  returning v.id, v.user_id, v.title, v.description, v.event_name, v.hashtags,
            v.location_name, v.location_city, v.thumbnail_url, v.video_url,
            v.moderation_status, v.moderation_attempts, v.created_at, v.moderation_claimed_at;
end $$;

create function public.record_video_moderation(
  video_key uuid, approved boolean, flag_categories text[], flag_reason text,
  flag_confidence numeric, model_name text, frame_count integer, expected_claim timestamptz default null
) returns text language plpgsql security definer set search_path = public as $$
declare v public.videos;
begin
  select * into v from public.videos where id = video_key for update;
  if not found then return 'missing'; end if;
  if expected_claim is not null and v.moderation_claimed_at is distinct from expected_claim then return v.moderation_status; end if;
  -- An admin's removal is final, and a decision for an outdated claim is ignored.
  if v.moderation_status not in ('pending', 'legacy') then return v.moderation_status; end if;
  update public.videos set
    moderation_status = case when approved then 'approved' else 'flagged' end,
    moderation_categories = coalesce(flag_categories, '{}'),
    moderation_reason = flag_reason,
    moderation_checked_at = now(),
    moderation_claimed_at = null,
    moderation_error = null
  where id = video_key;
  if approved then
    update public.flagged_videos
       set status = 'released', reviewed_by = 'automatic re-check',
           admin_note = coalesce(admin_note, 'Approved after the uploader edited the video.')
     where video_id = video_key and status = 'flagged';
    return 'approved';
  end if;
  insert into public.flagged_videos (video_id, user_id, status, categories, reason, confidence, model, frames_checked)
  values (video_key, v.user_id, 'flagged', coalesce(flag_categories, '{}'), coalesce(flag_reason, 'Flagged for review'),
          flag_confidence, model_name, frame_count)
  on conflict (video_id) do update set
    status = 'flagged', categories = excluded.categories, reason = excluded.reason,
    confidence = excluded.confidence, model = excluded.model, frames_checked = excluded.frames_checked,
    flagged_at = now(), reviewed_at = null, reviewed_by = null;
  return 'flagged';
end $$;

-- A failed check is retried by the sweep; after 5 attempts a person decides.
create function public.release_video_moderation_claim(video_key uuid, failure text, expected_claim timestamptz default null)
returns text language plpgsql security definer set search_path = public as $$
declare v public.videos;
begin
  select * into v from public.videos where id = video_key for update;
  if not found or v.moderation_status not in ('pending', 'legacy') then return 'skipped'; end if;
  if expected_claim is not null and v.moderation_claimed_at is distinct from expected_claim then return 'skipped'; end if;
  if v.moderation_attempts >= 5 then
    return public.record_video_moderation(video_key, false, array['check_failed'],
      'The automatic check failed repeatedly: ' || left(coalesce(failure, 'unknown error'), 300), null, null, 0);
  end if;
  update public.videos set moderation_claimed_at = null, moderation_error = left(failure, 500) where id = video_key;
  return 'retry';
end $$;

revoke all on function public.claim_videos_for_moderation(uuid, integer, boolean, interval) from public, anon, authenticated;
revoke all on function public.record_video_moderation(uuid, boolean, text[], text, numeric, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.release_video_moderation_claim(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_videos_for_moderation(uuid, integer, boolean, interval) to service_role;
grant execute on function public.record_video_moderation(uuid, boolean, text[], text, numeric, text, integer, timestamptz) to service_role;
grant execute on function public.release_video_moderation_claim(uuid, text, timestamptz) to service_role;

-- Admin shortcuts for the SQL editor; the Table Editor works just as well.
create function public.release_flagged_video(video_key uuid, note text default null)
returns void language sql security definer set search_path = public as $$
  update public.flagged_videos set status = 'released', admin_note = coalesce(note, admin_note) where video_id = video_key;
$$;
create function public.remove_flagged_video(video_key uuid, note text default null)
returns void language sql security definer set search_path = public as $$
  update public.flagged_videos set status = 'removed', admin_note = coalesce(note, admin_note) where video_id = video_key;
$$;
revoke all on function public.release_flagged_video(uuid, text) from public, anon, authenticated;
revoke all on function public.remove_flagged_video(uuid, text) from public, anon, authenticated;

-- One row per flagged video with what an admin needs to decide.
create view public.flagged_videos_review with (security_invoker = true) as
select f.video_id, f.status, f.categories, f.reason, f.confidence, f.flagged_at,
       v.title, v.description, v.hashtags, v.location_name, v.video_url, v.thumbnail_url,
       p.username as uploader_username, p.email as uploader_email,
       f.reviewed_at, f.reviewed_by, f.admin_note
  from public.flagged_videos f
  join public.videos v on v.id = f.video_id
  left join public.profiles p on p.id = f.user_id
 order by (f.status = 'flagged') desc, f.flagged_at desc;
revoke all on public.flagged_videos_review from public, anon, authenticated;

-- Private bucket for the still frames the app sends with each upload.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('moderation-frames', 'moderation-frames', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
create policy moderation_frames_owner_upload on storage.objects for insert to authenticated
with check (
  bucket_id = 'moderation-frames'
  and exists (
    select 1 from public.videos v
     where v.id::text = (storage.foldername(name))[1]
       and v.user_id = auth.uid()
       and v.moderation_status = 'pending'
  )
);

-- Deals discovery reads videos with definer rights, so it must apply the same rule.
-- Read-only discovery: no relationship embeds and no exposure of booking/customer rows.
create or replace function public.public_deals_events(page_size integer default 60, page_offset integer default 0)
returns jsonb language sql stable security definer set search_path = public
as $$
  with eligible as (
    select e.*, offers.product_count, inventory.table_count
    from public.events e
    cross join lateral (
      select count(*)::integer as product_count from public.products p
      where p.event_id = e.id and p.is_active and p.available_quantity > 0 and p.price > 0
    ) offers
    cross join lateral (
      select count(*)::integer as table_count from public.event_tables t
      where t.event_id = e.id and t.is_active and t.seat_price > 0
        and t.seats - coalesce((select sum(b.seats) from public.event_table_bookings b
          where b.table_id = t.id and b.state in ('held', 'confirmed') and b.starts_at is null), 0)
          >= case when t.whole_table then t.seats else 1 end
    ) inventory
    where e.is_public and e.status in ('open', 'published')
      and coalesce(e.end_date, e.start_date) > now()
      and (offers.product_count > 0 or inventory.table_count > 0)
  ), page as (
    select * from eligible order by created_at desc, id
    limit least(greatest(page_size, 1), 100) + 1 offset greatest(page_offset, 0)
  ), visible as (
    select * from page order by created_at desc, id limit least(greatest(page_size, 1), 100)
  )
  select jsonb_build_object(
    'hasMore', (select count(*) from page) > least(greatest(page_size, 1), 100),
    'events', coalesce((select jsonb_agg((select jsonb_object_agg(field.key, field.value)
      from jsonb_each(to_jsonb(e)) field where field.key = any(array[
        'id','user_id','creator_id','event_name','description','start_date','end_date',
        'location_name','location_city','location_latitude','location_longitude',
        'max_attendees','current_attendees','ticket_price','currency','image_url',
        'category','hashtags','video_id','business_id','is_public','requires_approval',
        'status','created_at','updated_at','product_count','table_count'
      ])) || jsonb_build_object(
      'has_products', e.product_count > 0, 'has_tables', e.table_count > 0,
      'video', (select jsonb_build_object('id', v.id, 'title', v.title, 'thumbnail_url', v.thumbnail_url, 'video_url', v.video_url)
        from public.videos v where v.id = e.video_id and v.moderation_status in ('approved', 'legacy')),
      'creator', (select jsonb_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name, 'avatar_url', p.avatar_url)
        from public.profiles p where p.id = coalesce(nullif(to_jsonb(e)->>'creator_id','')::uuid, e.user_id))
    ) order by e.created_at desc, e.id) from visible e), '[]'::jsonb)
  );
$$;
revoke all on function public.public_deals_events(integer, integer) from public, anon, authenticated;
grant execute on function public.public_deals_events(integer, integer) to service_role;
