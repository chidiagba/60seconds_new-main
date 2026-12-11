-- Reviewing flagged videos in the Supabase dashboard.
--
-- Admins work in Table Editor → flagged_videos:
--   1. Filter status = flagged.
--   2. Watch: copy the link in watch_video into a browser tab, or find storage_file in
--      Storage → videos, where the dashboard plays the file.
--   3. Decide: change status with the dropdown —
--        released → approved: the video goes into every feed at once;
--        removed  → rejected: the video is hidden for everyone, and its files are deleted
--                   from Storage within a few minutes by the moderation-file-cleanup function.
--      reviewed_at / reviewed_by fill in automatically; admin_note is free text.
--
-- No app account is needed. App users still cannot read anyone else's flags or change any.

-- A real type, so the Table Editor shows status as a dropdown and rejects typos.
create type public.video_review_status as enum ('flagged', 'released', 'removed');
drop view public.flagged_videos_review;
drop index public.flagged_videos_open;
drop trigger flagged_videos_sync_video on public.flagged_videos;
alter table public.flagged_videos drop constraint flagged_videos_status_check;
alter table public.flagged_videos alter column status drop default;
alter table public.flagged_videos alter column status type public.video_review_status using status::public.video_review_status;
alter table public.flagged_videos alter column status set default 'flagged';
create index flagged_videos_open on public.flagged_videos (flagged_at) where status = 'flagged';
create trigger flagged_videos_sync_video after insert or update of status on public.flagged_videos
  for each row execute function public.sync_flagged_video_status();

-- What an admin needs to decide, on the same row they edit.
alter table public.flagged_videos
  add column video_title text,
  add column watch_video text,
  add column cover_image text,
  add column storage_file text,
  add column uploaded_by text,
  add column storage_deleted_at timestamptz,
  add column storage_error text;
comment on column public.flagged_videos.status is 'flagged = waiting for review; released = approved, shown in all feeds; removed = rejected, hidden and its files deleted';
comment on column public.flagged_videos.watch_video is 'Open this link in a browser to watch the video';
comment on column public.flagged_videos.storage_file is 'Where the file is in Storage (bucket / path); the dashboard can play it there';
comment on column public.flagged_videos.storage_deleted_at is 'When a rejected video''s files were deleted from Storage';

-- A full public link for a stored path, so a bare path in videos.video_url still opens.
create function public.moderation_public_url(bucket text, location text) returns text
language plpgsql stable security definer set search_path = public as $$
declare base text;
begin
  if location is null or btrim(location) = '' then return null; end if;
  if location ~* '^https?://' then return location; end if;
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = ''moderation_project_url''' into base;
  exception when others then base := null;
  end;
  if base is null then return bucket || '/' || ltrim(location, '/'); end if;
  return rtrim(base, '/') || '/storage/v1/object/public/' || bucket || '/' || ltrim(location, '/');
end $$;
revoke all on function public.moderation_public_url(text, text) from public, anon, authenticated;

create function public.moderation_storage_location(bucket text, location text) returns text
language sql immutable as $$
  select case
    when location is null or btrim(location) = '' then null
    when location ~ '/storage/v1/object/(public|sign|authenticated)/' then
      regexp_replace(split_part(location, '?', 1), '^.*/storage/v1/object/(public|sign|authenticated)/([^/]+)/', '\2 / ')
    when location ~* '^https?://' then location
    else bucket || ' / ' || ltrim(location, '/')
  end;
$$;

create function public.fill_flagged_video_details() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.videos; p public.profiles;
begin
  select * into v from public.videos where id = new.video_id;
  select * into p from public.profiles where id = new.user_id;
  new.video_title := coalesce(nullif(btrim(v.title), ''), '(untitled)');
  new.watch_video := public.moderation_public_url('videos', coalesce(nullif(v.video_url, ''), v.watermarked_video_url));
  new.cover_image := public.moderation_public_url('images', v.thumbnail_url);
  new.storage_file := public.moderation_storage_location('videos', coalesce(nullif(v.video_url, ''), v.watermarked_video_url));
  new.uploaded_by := concat_ws(' · ', '@' || nullif(p.username, ''), p.email);
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.storage_deleted_at := null;
    new.storage_error := null;
  end if;
  return new;
end $$;
revoke all on function public.fill_flagged_video_details() from public, anon, authenticated;
create trigger flagged_videos_fill_details before insert or update on public.flagged_videos
  for each row execute function public.fill_flagged_video_details();
update public.flagged_videos set video_title = video_title; -- fill the new columns for existing rows

-- Same review view as before, now with the watch link first.
create view public.flagged_videos_review with (security_invoker = true) as
select f.video_id, f.status, f.watch_video, f.video_title, f.uploaded_by, f.categories, f.reason, f.confidence, f.flagged_at,
       v.description, v.hashtags, v.location_name, f.cover_image, f.storage_file,
       f.reviewed_at, f.reviewed_by, f.admin_note, f.storage_deleted_at
  from public.flagged_videos f
  join public.videos v on v.id = f.video_id
 order by (f.status = 'flagged') desc, f.flagged_at desc;
revoke all on public.flagged_videos_review from public, anon, authenticated;

-- For moderation-file-cleanup: rejected videos whose files still need deleting, and the result.
-- A file another visible video still uses is left alone.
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
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Recording the result must not count as a new edit of the row.
  update public.flagged_videos
     set storage_deleted_at = case when failure is null then now() end,
         storage_error = left(failure, 500)
   where video_id = video_key and status = 'removed';
end $$;
create index flagged_videos_files_to_delete on public.flagged_videos (reviewed_at)
  where status = 'removed' and storage_deleted_at is null;
revoke all on function public.moderation_video_files(uuid) from public, anon, authenticated;
revoke all on function public.moderation_files_to_delete(integer) from public, anon, authenticated;
revoke all on function public.record_moderation_file_deletion(uuid, text) from public, anon, authenticated;
grant execute on function public.moderation_files_to_delete(integer) to service_role;
grant execute on function public.record_moderation_file_deletion(uuid, text) to service_role;
