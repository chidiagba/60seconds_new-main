-- Admin review for video moderation.
--
-- The Supabase dashboard cannot play videos, so admins review flagged and pending
-- uploads in the app (Settings → Content moderation, also at /admin/moderation on
-- the web). Approving releases the video to every feed; rejecting hides it for
-- everyone and the moderation-admin Edge Function deletes its files from Storage.
--
-- Admins are listed in public.moderation_admins. Add one in the SQL editor:
--   insert into public.moderation_admins (user_id, note)
--   select id, 'Head of content' from auth.users where email = 'admin@example.com';

create table public.moderation_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text,
  added_at timestamptz not null default now()
);
alter table public.moderation_admins enable row level security;
revoke all on public.moderation_admins from anon, authenticated;

create function public.is_moderation_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.moderation_admins where user_id = auth.uid());
$$;
revoke all on function public.is_moderation_admin() from public, anon;
grant execute on function public.is_moderation_admin() to authenticated;

-- The video guard stops signed-in users from changing moderation fields. An admin's
-- decision runs inside a signed-in session, so the trigger that applies it marks the
-- one row it is updating, and the guard lets exactly that update through. App users
-- cannot set this marker: set_config is not exposed through the API.
create or replace function public.sync_flagged_video_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('moderation.decision_for', new.video_id::text, true);
  update public.videos
     set moderation_status = case new.status
           when 'released' then 'approved'
           when 'removed' then 'removed'
           else 'flagged' end,
         moderation_claimed_at = null
   where id = new.video_id;
  perform set_config('moderation.decision_for', '', true);
  return new;
end $$;
revoke all on function public.sync_flagged_video_status() from public, anon, authenticated;

create or replace function public.guard_video_moderation() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') and coalesce(auth.role(),'') not in ('authenticated','anon') then
    return new;
  end if;
  if tg_op = 'UPDATE' and current_setting('moderation.decision_for', true) = new.id::text
     and current_user not in ('authenticated', 'anon') then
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

-- Track the deletion of a rejected video's files from Storage.
alter table public.flagged_videos
  add column storage_deleted_at timestamptz,
  add column storage_error text;
create index flagged_videos_files_to_delete on public.flagged_videos (reviewed_at)
  where status = 'removed' and storage_deleted_at is null;

-- The review list. view: 'flagged' (waiting for an admin), 'pending' (not yet checked
-- automatically), 'approved' or 'rejected' (decisions so far).
create function public.moderation_review_queue(view text default 'flagged', page_size integer default 30, page_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  size integer := least(greatest(coalesce(page_size, 30), 1), 100);
  skip integer := greatest(coalesce(page_offset, 0), 0);
  items jsonb;
begin
  if not public.is_moderation_admin() then
    raise exception 'Only moderation admins can review videos' using errcode = '42501';
  end if;
  if view not in ('flagged', 'pending', 'approved', 'rejected') then
    raise exception 'Unknown review list' using errcode = '22023';
  end if;

  with rows as (
    select v.id as video_id, v.title, v.description, v.hashtags, v.location_name, v.location_city,
           v.video_url, v.watermarked_video_url, v.thumbnail_url, v.created_at as uploaded_at, v.moderation_status,
           v.moderation_error, v.moderation_attempts,
           f.status as review_status, f.categories, f.reason, f.confidence, f.flagged_at,
           f.reviewed_at, f.reviewed_by, f.admin_note, f.storage_deleted_at, f.storage_error,
           p.username as uploader_username, p.full_name as uploader_name, p.email as uploader_email, p.user_type as uploader_type,
           coalesce(f.flagged_at, v.created_at) as sort_at
      from public.videos v
      left join public.flagged_videos f on f.video_id = v.id
      left join public.profiles p on p.id = v.user_id
     where case view
             when 'flagged' then v.moderation_status = 'flagged'
             when 'pending' then v.moderation_status = 'pending'
             when 'approved' then f.status = 'released' and v.moderation_status = 'approved'
             else v.moderation_status = 'removed'
           end
     order by case when view in ('flagged', 'pending') then coalesce(f.flagged_at, v.created_at) end asc,
              case when view in ('approved', 'rejected') then f.reviewed_at end desc nulls last,
              v.id
     limit size offset skip
  )
  select coalesce(jsonb_agg(to_jsonb(r) - 'sort_at'), '[]'::jsonb) into items from rows r;

  return jsonb_build_object(
    'items', items,
    'counts', jsonb_build_object(
      'flagged', (select count(*) from public.videos where moderation_status = 'flagged'),
      'pending', (select count(*) from public.videos where moderation_status = 'pending')
    ),
    'hasMore', jsonb_array_length(items) = size
  );
end $$;
revoke all on function public.moderation_review_queue(text, integer, integer) from public, anon;
grant execute on function public.moderation_review_queue(text, integer, integer) to authenticated;

-- A video's files in Storage, leaving out any file another visible video still uses.
create function public.moderation_video_files(video_key uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('url', f.url, 'kind', f.kind)), '[]'::jsonb)
    from public.videos v
    cross join lateral (values (v.video_url, 'video'), (v.watermarked_video_url, 'video'), (v.thumbnail_url, 'thumbnail')) as f(url, kind)
   where v.id = video_key and nullif(btrim(f.url), '') is not null
     and not exists (
       select 1 from public.videos o
        where o.id <> v.id and o.moderation_status <> 'removed'
          and f.url in (o.video_url, o.watermarked_video_url, o.thumbnail_url));
$$;
revoke all on function public.moderation_video_files(uuid) from public, anon, authenticated;

-- An admin's decision. 'approve' releases the video to all feeds; 'reject' hides it
-- for everyone (uploader included) and returns its file paths so the Edge Function
-- can delete them. Works for flagged videos and for pending ones not yet checked.
create function public.moderation_decide(video_key uuid, decision text, note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.videos;
  reviewer text;
begin
  if not public.is_moderation_admin() then
    raise exception 'Only moderation admins can review videos' using errcode = '42501';
  end if;
  if decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;
  select * into v from public.videos where id = video_key for update;
  if not found then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  if v.moderation_status = 'removed' then
    raise exception 'This video was already rejected and its files deleted' using errcode = '22023';
  end if;
  select coalesce(nullif(p.email, ''), nullif(p.username, ''), auth.uid()::text) into reviewer
    from public.profiles p where p.id = auth.uid();
  reviewer := coalesce(reviewer, auth.uid()::text);

  -- The flagged_videos row is the record of the decision; its trigger updates the video.
  insert into public.flagged_videos (video_id, user_id, status, categories, reason, reviewed_at, reviewed_by, admin_note)
  values (video_key, v.user_id, case decision when 'approve' then 'released' else 'removed' end,
          coalesce(v.moderation_categories, '{}'),
          coalesce(v.moderation_reason, 'Reviewed by an admin before the automatic check'),
          now(), reviewer, nullif(btrim(note), ''))
  on conflict (video_id) do update set
    status = excluded.status,
    reviewed_at = now(),
    reviewed_by = excluded.reviewed_by,
    admin_note = coalesce(excluded.admin_note, flagged_videos.admin_note),
    storage_deleted_at = null,
    storage_error = null;

  perform set_config('moderation.decision_for', video_key::text, true);
  update public.videos set moderation_checked_at = coalesce(moderation_checked_at, now()), moderation_error = null
   where id = video_key;
  perform set_config('moderation.decision_for', '', true);

  return jsonb_build_object(
    'videoId', video_key,
    'userId', v.user_id,
    'status', case decision when 'approve' then 'approved' else 'removed' end,
    'files', case when decision = 'reject' then public.moderation_video_files(video_key) else '[]'::jsonb end
  );
end $$;
revoke all on function public.moderation_decide(uuid, text, text) from public, anon;
grant execute on function public.moderation_decide(uuid, text, text) to authenticated;

-- For the Edge Function: rejected videos whose files still need deleting (including
-- ones removed in the Table Editor or with remove_flagged_video), and recording the result.
create function public.moderation_files_to_delete(batch_size integer default 20)
returns table (video_id uuid, user_id uuid, files jsonb)
language sql stable security definer set search_path = public as $$
  select f.video_id, v.user_id, public.moderation_video_files(f.video_id)
    from public.flagged_videos f
    join public.videos v on v.id = f.video_id
   where f.status = 'removed' and v.moderation_status = 'removed' and f.storage_deleted_at is null
   order by f.reviewed_at nulls first
   limit least(greatest(coalesce(batch_size, 20), 1), 100);
$$;
create function public.record_moderation_file_deletion(video_key uuid, failure text default null)
returns void language sql security definer set search_path = public as $$
  update public.flagged_videos
     set storage_deleted_at = case when failure is null then now() end,
         storage_error = left(failure, 500)
   where video_id = video_key and status = 'removed';
$$;
revoke all on function public.moderation_files_to_delete(integer) from public, anon, authenticated;
revoke all on function public.record_moderation_file_deletion(uuid, text) from public, anon, authenticated;
grant execute on function public.moderation_files_to_delete(integer) to service_role;
grant execute on function public.record_moderation_file_deletion(uuid, text) to service_role;
