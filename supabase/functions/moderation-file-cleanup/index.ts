// Deletes the files of videos an admin rejected in the Supabase dashboard.
//
// An admin rejects a video by setting flagged_videos.status to 'removed' in the Table Editor
// (or with remove_flagged_video). The video is hidden at once by the database; this function,
// run every few minutes by pg_cron with "Authorization: Bearer <MODERATION_WORKER_SECRET>",
// then deletes its video and cover files from Storage and records the result in
// flagged_videos.storage_deleted_at. Failed deletions are retried on the next run.
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { workerAuthorized } from '../_shared/worker-auth.ts';
import { groupByBucket, type VideoFile } from './storage-files.ts';

// deno-lint-ignore no-explicit-any
type Client = any;

/** Deletes the files and records the outcome. Returns an error message, or null when done. */
export async function deleteVideoFiles(service: Client, videoId: string, ownerId: string, files: VideoFile[], projectUrl: string): Promise<string | null> {
  const failures: string[] = [];
  for (const [bucket, paths] of groupByBucket(files, projectUrl, ownerId)) {
    const { error } = await service.storage.from(bucket).remove(paths);
    if (error) failures.push(`${bucket}: ${error.message || 'remove failed'}`);
  }
  const failure = failures.length ? failures.join('; ') : null;
  await service.rpc('record_moderation_file_deletion', { video_key: videoId, failure });
  return failure;
}

export async function handle(req: Request): Promise<Response> {
  const headers = corsForRequest(req);
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  if (!(await workerAuthorized(req, Deno.env.get('MODERATION_WORKER_SECRET')))) return reply({ error: 'Not allowed' }, 401);

  const projectUrl = Deno.env.get('SUPABASE_URL')!;
  const service = createServiceClient(projectUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await service.rpc('moderation_files_to_delete', { batch_size: 20 });
  if (error) {
    console.error('moderation-file-cleanup: listing failed', error);
    return reply({ error: 'Listing failed' }, 500);
  }
  let deleted = 0, failed = 0;
  for (const row of (data || []) as { video_id: string; user_id: string; files: VideoFile[] }[]) {
    const failure = await deleteVideoFiles(service, row.video_id, row.user_id, row.files || [], projectUrl);
    if (failure) { failed++; console.error('moderation-file-cleanup: will retry', row.video_id, failure); } else deleted++;
  }
  return reply({ deleted, failed });
}

Deno.serve(handle);
