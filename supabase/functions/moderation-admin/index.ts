// Admin decisions on videos, and deleting the files of rejected ones.
//
// Callers:
// - A moderation admin in the app, with their sign-in token and
//   { action: 'approve' | 'reject', videoId, note? }. The database checks that the caller
//   is in public.moderation_admins. Approve releases the video to all feeds; reject hides it
//   for everyone and deletes its video and cover files from Storage.
// - The scheduled sweep, with "Authorization: Bearer <MODERATION_WORKER_SECRET>" and
//   { action: 'purge' }: deletes files of videos rejected elsewhere (Table Editor, SQL editor)
//   and retries deletions that failed.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { workerAuthorized } from '../_shared/worker-auth.ts';
import { groupByBucket, type VideoFile } from './storage-files.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

  const projectUrl = Deno.env.get('SUPABASE_URL')!;
  const service = createServiceClient(projectUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const input = await req.json().catch(() => ({}));

  if (await workerAuthorized(req, Deno.env.get('MODERATION_WORKER_SECRET'))) {
    if (input.action !== 'purge') return reply({ error: 'Workers can only purge' }, 400);
    const { data, error } = await service.rpc('moderation_files_to_delete', { batch_size: 20 });
    if (error) return reply({ error: error.message }, 500);
    let deleted = 0, failed = 0;
    for (const row of (data || []) as { video_id: string; user_id: string; files: VideoFile[] }[]) {
      (await deleteVideoFiles(service, row.video_id, row.user_id, row.files || [], projectUrl)) ? failed++ : deleted++;
    }
    return reply({ deleted, failed });
  }

  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  if (!token) return reply({ error: 'Please sign in again.' }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth?.user) return reply({ error: 'Please sign in again.' }, 401);

  const action = input.action;
  const videoId = typeof input.videoId === 'string' ? input.videoId : '';
  if ((action !== 'approve' && action !== 'reject') || !UUID.test(videoId)) return reply({ error: 'Choose approve or reject for a video.' }, 400);
  const note = typeof input.note === 'string' ? input.note.slice(0, 500) : null;

  // The decision runs as the admin, so the database applies its own admin check.
  const asAdmin = createClient(projectUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await asAdmin.rpc('moderation_decide', { video_key: videoId, decision: action, note });
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : error.code === '22023' ? 409 : 500;
    if (status === 500) console.error('moderation-admin: decision failed', error);
    return reply({ error: status === 500 ? 'The decision could not be saved. Try again.' : error.message }, status);
  }
  const result = data as { status: string; userId: string; files: VideoFile[] };
  if (action === 'approve') return reply({ status: 'approved' });

  const failure = await deleteVideoFiles(service, videoId, result.userId, result.files || [], projectUrl);
  if (failure) console.error('moderation-admin: file deletion failed, the sweep will retry', videoId, failure);
  return reply({ status: 'removed', filesDeleted: !failure });
}

Deno.serve(handle);
