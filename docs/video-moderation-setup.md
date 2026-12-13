# Deployed status — 7 December 2026

The database, private frame bucket, admin review view, worker secret and
Vault-backed two-minute sweep are deployed. `moderate-video` and `guest-event`
are deployed. No Anthropic API key is configured, as instructed by the user.

**Current mode: manual review.** New uploads become pending, then the app call
or scheduled worker flags them for an admin. They are not automatically approved.
Admins release or remove them through the review table/SQL editor. Existing
1,084 videos remain legacy and visible; their automated backfill is deferred.
The worker rejects legacy-backfill requests while no API key is configured.

To enable automated checks later, set ANTHROPIC_API_KEY as a Supabase secret.
The deployed function will use it automatically; keep the existing worker secret
in sync with its Vault entry. Model IDs should be checked against the
[official model catalogue](https://platform.claude.com/docs/en/models/overview).
The implementation rejects decisions from stale claims after a video is edited.
Authenticated edits through definer-rights media functions also require recheck.

See `migration-setup-2026-12-07.txt` for deployment evidence and GitHub status.

---

# Video content moderation — setup and admin guide

When an Anthropic key is configured, uploaded videos are checked by Claude (vision) against the content policy. Without it, the deployed worker requires manual admin review. The policy is:
only **violent**, **political**, **religious**, **nudity or sexual**, **hate** and **illegal drug**
content is flagged. Everything else is published,
including music of every genre playing in the background (gospel and songs with political or
religious lyrics included), and dark or blurry club footage. A video is political or religious
only when it is itself a rally, campaign, service, sermon or ritual, not because of a song, a flag
or a cross in the crowd. Revealing outfits, swimwear and dancing are not nudity; alcohol, cigarettes,
vapes and shisha are not drugs. Any sexualised content involving a possible minor is flagged.
If there are no frames, the title, description and hashtags are checked.

| Status on `videos.moderation_status` | Who can see the video |
|---|---|
| `pending` — just uploaded, being checked | Only the uploader |
| `approved` — passed, or released by an admin | Everyone |
| `flagged` — failed the check, waiting for an admin | Only the uploader |
| `removed` — an admin removed it | Nobody |
| `legacy` — uploaded before moderation existed, not yet checked | Everyone (until the backfill runs) |

Flagged videos are listed in **`public.flagged_videos`**, where an admin watches them and releases or removes them from the Supabase dashboard (see *Reviewing flagged videos* below).

## How it works

1. The app uploads the video as before. The database forces every new video to `pending`, so
   nobody else can see it yet. App users cannot change their own moderation status.
2. The app grabs 6 still frames from the local video file, puts them in the private
   `moderation-frames` bucket, and calls the `moderate-video` Edge Function.
3. The function sends the frames plus the title, description and hashtags to Claude and records the
   result. Anything doubtful (confidence under 0.6) is flagged for a person rather than published.
   Frames are deleted after the check.
4. A scheduled sweep (every 2 minutes) finishes any check the app could not, e.g. if the app was
   closed mid-upload. A check that fails 5 times is flagged for a person.
5. If an uploader later edits the video's file, cover, title, description or hashtags, it goes back
   to `pending` and is checked again.

Files:

| File | Purpose |
|---|---|
| `supabase/migrations/20261205090000_video_content_moderation.sql` | Status columns, visibility rule, `flagged_videos` table, review view, queue functions, frames bucket |
| `supabase/functions/moderate-video/index.ts` | The checker (Edge Function) |
| `supabase/functions/_shared/video-moderation.ts` | Content policy prompt and decision rules |
| `supabase/functions/guest-event/index.ts` | Public event pages now only show approved videos |
| `utils/video-moderation.ts`, `components/ModerationBadge.tsx` | App: send frames after upload; "only you" badge on the uploader's profile |
| `app/(tabs)/upload.tsx`, `app/(tabsbusiness)/upload.tsx`, both `profile.tsx` | Wiring for the two items above |
| `scripts/moderate-existing-videos.mjs` | One-off backfill for videos uploaded before this change |
| `tests/video-moderation.sql`, `tests/video-moderation.test.cjs` | Tests (also added to `scripts/test-database.py`) |

## Deploy — in this order

Deploy `moderate-video` before activating the migration. Deploy `guest-event` after its new database columns exist. Without an API key the deployed worker routes new uploads to manual review.

### 1. Secrets

Get an API key from the Claude Console (console.anthropic.com), and make a long random worker secret
(for example `openssl rand -hex 32`).

```bash
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
supabase secrets set MODERATION_WORKER_SECRET=<random secret>
# Optional:
supabase secrets set MODERATION_MODEL=claude-sonnet-5-5        # default; claude-haiku-5-5 is ~20x cheaper but less precise
```

### 2. Edge Function

```bash
supabase functions deploy moderate-video
```

Deploy guest-event after step 3; it reads the new moderation columns.

### 3. Migration

Before `supabase db push`, compare `supabase_migrations.schema_migrations` with the repo: the
4 December deployment skipped some older migrations, and they must be applied first, in order.

```bash
supabase db push
supabase functions deploy guest-event
```

### 4. Scheduled sweep

In the dashboard, enable the `pg_cron` and `pg_net` extensions (Database → Extensions), then run this
in the SQL editor with your project URL and the worker secret from step 1:

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'moderation_project_url');
select vault.create_secret('<MODERATION_WORKER_SECRET>', 'moderation_worker_secret');

select cron.schedule('moderate-videos-sweep', '*/2 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'moderation_project_url')
           || '/functions/v1/moderate-video',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'moderation_worker_secret')
    ),
    body := '{"batch": 5}'::jsonb,
    timeout_milliseconds := 120000
  );
$$);
```

### 5. Check the existing videos (backfill; requires an Anthropic key)

Run from a computer with Node 18+ and ffmpeg installed, in the repo folder:

```bash
export SUPABASE_URL=https://<project-ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=<service role key>
export MODERATION_WORKER_SECRET=<same secret as step 1>

node scripts/moderate-existing-videos.mjs --dry-run    # how many videos need checking
node scripts/moderate-existing-videos.mjs --limit 20   # try a small batch, then look at the results
node scripts/moderate-existing-videos.mjs              # check the rest
```

Existing videos stay public while they wait, and are hidden as soon as they are flagged.
Re-run the script to retry any failures.

### 6. App release

Ship a new app build so uploads send frames straight away. Uploads from older app versions are still
hidden until checked, but the sweep only has their cover image to go on, so more of them will land in
the admin queue.

## Reviewing flagged videos (admins, in the Supabase dashboard)

No app account is needed. Everything happens in the Supabase dashboard.

**1. Find what is waiting.** Table Editor → `flagged_videos` → filter `status` = `flagged`.
Each row shows `video_title`, `uploaded_by`, `categories` (`violence`, `political`, `religious`, `nudity`, `hate`, `drugs`, or `check_failed` when
the check could not run),
the `reason`, and the `confidence` of the automatic check. Rows flagged before 11 December 2026 may
show older categories (`not_nightlife`, `other_unsafe`, `low_confidence`, `no_frames`); see
*Re-checking videos flagged under the old rules* below.

**2. Watch the video.** Either:
- copy the link in `watch_video` (and `cover_image` for the cover) and open it in a new browser tab, or
- go to **Storage → videos**, open the folder and file shown in `storage_file`
  (for example `videos / <uploader id>/1733912345_ab12cd.mp4`) and press play in the preview.

**3. Decide.** In the same row, change `status` with the dropdown:

| Set `status` to | What happens |
|---|---|
| `released` | **Approved.** The video appears in every feed straight away (home, nearby, profiles, event pages), and its row leaves `flagged_videos` (refresh the table to see it go). |
| `removed` | **Rejected.** The video disappears for everyone, including the uploader, straight away. Within a few minutes its video and cover files are deleted from Storage; `storage_deleted_at` then shows when. |

`reviewed_at` and `reviewed_by` fill in automatically; write anything you like in `admin_note`
before changing the status. So `flagged_videos` only ever holds videos that are waiting (`flagged`)
or rejected (`removed`). Every decision, including approvals, is kept in **`video_moderation_log`**.
To take down a video that was already approved, run
`select public.remove_flagged_video('<video id>', 'reason');` in the SQL editor.
Only the uploader's own files are deleted (their folder in `videos`, their covers in
`images/thumbnails`), and never a file another visible video still uses. If an uploader later
edits an approved video, it goes back for a fresh check.

The same in the SQL editor:

```sql
select * from public.flagged_videos_review where status = 'flagged' order by flagged_at;  -- what is waiting
select public.release_flagged_video('<video id>', 'Venue promo, fine');                   -- approve (row leaves the list)
select public.remove_flagged_video('<video id>', 'Street fight');                         -- reject
```

### Deploy this part

```bash
supabase db push                                       # migrations 20261211100000 and 20261211110000
supabase functions deploy moderation-file-cleanup     # uses the existing MODERATION_WORKER_SECRET
```

Then schedule the clean-up in the SQL editor (it uses the Vault secrets from step 4 above):

```sql
select cron.schedule('moderation-file-cleanup', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'moderation_project_url')
           || '/functions/v1/moderation-file-cleanup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'moderation_worker_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);
```

### Re-checking videos flagged under the old rules

Videos flagged before this change for reasons the policy no longer uses (`not_nightlife`,
`other_unsafe`, `low_confidence`, `no_frames`) can be checked again with the new rules (`other_unsafe`
ones are re-checked too, now against the separate nudity, hate and drug rules). Run in the
SQL editor; the scheduled check picks them up within a few minutes and publishes those that do not
fall under any of the six reasons:

```sql
update public.videos v
   set moderation_status = 'pending', moderation_attempts = 0, moderation_claimed_at = null, moderation_error = null
  from public.flagged_videos f
 where f.video_id = v.id and f.status = 'flagged' and v.moderation_status = 'flagged'
   and not (f.categories && array['violence', 'political', 'religious', 'nudity', 'hate', 'drugs']);
```

Or approve them directly: set `status` to `released` on those rows in the Table Editor.

## Cost

These are estimates. Each check sends 6 frames of 768 px plus the text, which comes to roughly
3,500 input tokens and 150 output tokens. With `claude-sonnet-5-5` that is about 1 US cent per video;
with `claude-haiku-5-5` it is about 0.05 cents. Check current pricing at
https://platform.claude.com/docs/en/models/overview.

## Known limits

- **Only pictures and text are checked, not sound.** A video whose political or violent content is
  only in the audio can pass.
- **The app supplies the frames for new uploads.** A tampered app could send misleading frames.
  The backfill script avoids this by extracting frames itself with ffmpeg; doing the same for new
  uploads would need a small server (not an Edge Function) running ffmpeg.
- **Deleted files can stay cached for a while.** Rejected videos' files are deleted from Storage,
  but a CDN or browser that already loaded a public link may keep a copy for a short time.
- **The model can be wrong.** It flags anything it suspects falls under one of the six reasons, even
  when unsure, so a person decides; everything else is published without review.
- **Without `ANTHROPIC_API_KEY` nothing is checked automatically**: every upload is held with
  `check_failed` until an admin releases it.

## Pausing and resuming

Automatic moderation is **paused** by migration `20261215100000_pause_video_moderation.sql`. While it's paused:
- new and edited videos are published straight away;
- `moderate-video` does not call the AI, and the cron sweep does nothing;
- the app does not upload check frames.

Videos that were waiting for a check were published when the migration ran. Flagged videos stay in `flagged_videos`, where you can release or remove them by hand.

To release every flagged video at once:

```sql
update public.flagged_videos set status = 'released' where status = 'flagged';
```

To turn moderation back on, open the Table Editor, go to `app_feature_flags`, and set `video_moderation` → `enabled = true`. Or run:

```sql
update public.app_feature_flags set enabled = true, updated_at = now() where name = 'video_moderation';
```

Videos published during the pause are not checked afterwards. To have the backfill check them too, mark them as legacy:

```sql
update public.videos set moderation_status = 'legacy' where moderation_reason like 'Published without a check%';
```
