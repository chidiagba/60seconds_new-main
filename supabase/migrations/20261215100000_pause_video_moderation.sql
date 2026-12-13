-- Pause automatic video moderation.
--
-- While paused, new and edited videos are published straight away, the moderate-video function
-- does not call the AI, and videos that were waiting for a check are published now. Flagged
-- videos stay in public.flagged_videos so they can still be released or removed by hand.
--
-- To turn moderation back on, in the Supabase Table Editor open app_feature_flags and set
-- video_moderation → enabled = true (or run the update at the end of docs/video-moderation-setup.md).

create table if not exists public.app_feature_flags (
  name text primary key,
  enabled boolean not null,
  note text,
  updated_at timestamptz not null default now()
);
alter table public.app_feature_flags enable row level security;
comment on table public.app_feature_flags is 'Switches for app features, changed from the Supabase dashboard.';

insert into public.app_feature_flags (name, enabled, note)
values ('video_moderation', false, 'Automatic video moderation. false = paused: new videos are published without a check.')
on conflict (name) do update set enabled = false, note = excluded.note, updated_at = now();

create or replace function public.video_moderation_enabled() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.app_feature_flags where name = 'video_moderation'), true);
$$;
grant execute on function public.video_moderation_enabled() to anon, authenticated, service_role;

-- Runs after videos_guard_moderation (triggers fire in name order), which marks new uploads pending.
create or replace function public.publish_when_moderation_paused() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.moderation_status = 'pending' and not public.video_moderation_enabled() then
    new.moderation_status := 'approved';
    new.moderation_reason := 'Published without a check: automatic moderation was paused';
    new.moderation_claimed_at := null;
  end if;
  return new;
end $$;
revoke all on function public.publish_when_moderation_paused() from public, anon, authenticated;
drop trigger if exists zz_publish_when_moderation_paused on public.videos;
create trigger zz_publish_when_moderation_paused before insert or update on public.videos
  for each row execute function public.publish_when_moderation_paused();

-- Publish everything that was waiting for a check.
update public.videos
   set moderation_status = 'approved',
       moderation_reason = 'Published without a check: automatic moderation was paused',
       moderation_claimed_at = null
 where moderation_status = 'pending';
