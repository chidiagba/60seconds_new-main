-- Released videos leave the flag list.
--
-- When a flagged video is released (status set to 'released' in the Table Editor, with
-- release_flagged_video, or by an automatic re-check), the video is published and its row is
-- deleted from flagged_videos, so the table only holds videos that are waiting or rejected.
-- Each decision is kept in video_moderation_log for the record.

create table public.video_moderation_log (
  id bigint generated always as identity primary key,
  video_id uuid not null,
  user_id uuid,
  decision text not null check (decision in ('released', 'removed')),
  categories text[] not null default '{}',
  reason text,
  confidence numeric(4,3),
  video_title text,
  uploaded_by text,
  flagged_at timestamptz,
  decided_at timestamptz not null default now(),
  decided_by text,
  admin_note text
);
create index video_moderation_log_video on public.video_moderation_log (video_id, decided_at desc);
alter table public.video_moderation_log enable row level security;
revoke all on public.video_moderation_log from anon, authenticated;
comment on table public.video_moderation_log is 'Every release or removal of a flagged video. Released videos no longer appear in flagged_videos.';

create function public.log_and_clear_flag_decision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('released', 'removed') and new.status is distinct from old.status then
    insert into public.video_moderation_log (video_id, user_id, decision, categories, reason, confidence, video_title, uploaded_by,
                                             flagged_at, decided_at, decided_by, admin_note)
    values (new.video_id, new.user_id, new.status::text, new.categories, new.reason, new.confidence, new.video_title, new.uploaded_by,
            new.flagged_at, coalesce(new.reviewed_at, now()), new.reviewed_by, new.admin_note);
  end if;
  -- The video itself was already published by flagged_videos_sync_video (it runs first).
  if new.status = 'released' then
    delete from public.flagged_videos where id = new.id;
  end if;
  return null;
end $$;
revoke all on function public.log_and_clear_flag_decision() from public, anon, authenticated;
-- Named so it runs after flagged_videos_sync_video (same-event triggers fire in name order).
create trigger flagged_videos_zz_clear_released after update of status on public.flagged_videos
  for each row execute function public.log_and_clear_flag_decision();

-- An approved video has no row any more, so removing it later must create one.
create or replace function public.remove_flagged_video(video_key uuid, note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.flagged_videos set status = 'removed', admin_note = coalesce(note, admin_note) where video_id = video_key;
  if not found then
    insert into public.flagged_videos (video_id, user_id, status, reason, admin_note, reviewed_at)
    select v.id, v.user_id, 'flagged', 'Removed by an admin', note, now() from public.videos v where v.id = video_key;
    update public.flagged_videos set status = 'removed' where video_id = video_key;
  end if;
end $$;
revoke all on function public.remove_flagged_video(uuid, text) from public, anon, authenticated;

-- Rows already released: record them and take them out of the list.
insert into public.video_moderation_log (video_id, user_id, decision, categories, reason, confidence, video_title, uploaded_by,
                                         flagged_at, decided_at, decided_by, admin_note)
select video_id, user_id, 'released', categories, reason, confidence, video_title, uploaded_by,
       flagged_at, coalesce(reviewed_at, now()), reviewed_by, admin_note
  from public.flagged_videos where status = 'released';
delete from public.flagged_videos where status = 'released';
