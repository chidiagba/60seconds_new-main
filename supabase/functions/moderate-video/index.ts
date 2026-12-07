// Checks uploaded videos against the 60seconds content policy with Claude vision.
//
// Two callers:
// - The app, right after an upload, with the uploader's sign-in token and { videoId }.
//   Only the uploader's own pending video can be checked this way.
// - The scheduled sweep and the backfill script, with
//   "Authorization: Bearer <MODERATION_WORKER_SECRET>" and either { videoId, includeLegacy }
//   or { batch, includeLegacy }. The sweep picks up anything the app did not finish.
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient, type ServiceDatabase } from '../_shared/service-client.ts';
import { workerAuthorized } from '../_shared/worker-auth.ts';
import { buildModerationRequest, decide, parseVerdict, type ImageInput } from '../_shared/video-moderation.ts';

const FRAMES_BUCKET = 'moderation-frames';
const MAX_FRAMES = 8;
const MAX_IMAGE_BYTES = 1_500_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ClaimedVideo = {
  id: string; user_id: string; title: string | null; description: string | null; event_name: string | null;
  hashtags: string[] | null; location_name: string | null; location_city: string | null;
  thumbnail_url: string | null; video_url: string | null; moderation_status: string; moderation_claimed_at: string;
};

/** Base64 without extra dependencies; chunked to stay within argument limits. */
function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const mediaTypeFor = (name: string, fallback = 'image/jpeg') =>
  /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : fallback;

async function loadFrames(db: ServiceDatabase, videoId: string): Promise<{ images: ImageInput[]; paths: string[] }> {
  const { data: files, error } = await db.storage.from(FRAMES_BUCKET).list(videoId, { limit: 50, sortBy: { column: 'name', order: 'asc' } });
  if (error) throw error;
  const paths = (files || []).filter(file => file.name && !file.name.startsWith('.')).map(file => `${videoId}/${file.name}`);
  const images: ImageInput[] = [];
  for (const path of paths.slice(0, MAX_FRAMES)) {
    const { data: blob, error: downloadError } = await db.storage.from(FRAMES_BUCKET).download(path);
    if (downloadError || !blob || blob.size > MAX_IMAGE_BYTES) continue;
    images.push({ mediaType: mediaTypeFor(path, blob.type || 'image/jpeg'), base64: encodeBase64(new Uint8Array(await blob.arrayBuffer())) });
  }
  return { images, paths };
}

/** Falls back to the stored cover image, but only from this project's own storage. */
async function loadThumbnail(url: string | null): Promise<ImageInput | null> {
  if (!url) return null;
  const projectHost = new URL(Deno.env.get('SUPABASE_URL')!).host;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.host !== projectHost) return null;
  const response = await fetch(parsed, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return null;
  const type = (response.headers.get('content-type') || '').split(';')[0];
  const mediaType = ['image/jpeg', 'image/png', 'image/webp'].includes(type) ? type : mediaTypeFor(parsed.pathname);
  return { mediaType, base64: encodeBase64(bytes) };
}

async function askClaude(video: ClaimedVideo, images: ImageInput[]) {
  const model = Deno.env.get('MODERATION_MODEL') || 'claude-sonnet-5-5';
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify(buildModerationRequest(model, video, images)),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 200);
    throw new Error(`Claude API ${response.status}: ${detail}`);
  }
  return { model, verdict: parseVerdict(await response.json()) };
}

async function moderate(db: ServiceDatabase, video: ClaimedVideo): Promise<string> {
  try {
    if (!Deno.env.get('ANTHROPIC_API_KEY')) {
      const { data, error } = await db.rpc('record_video_moderation', {
        video_key: video.id, expected_claim: video.moderation_claimed_at, approved: false, flag_categories: ['check_failed'],
        flag_reason: 'Automatic moderation is not configured. An admin must review this video before publishing.',
        flag_confidence: null, model_name: 'manual-review', frame_count: 0,
      });
      if (error) throw error;
      const { data: files } = await db.storage.from(FRAMES_BUCKET).list(video.id, { limit: 100 });
      if (files?.length) await db.storage.from(FRAMES_BUCKET).remove(files.map(file => `${video.id}/${file.name}`));
      return data;
    }
    const { images, paths } = await loadFrames(db, video.id);
    if (!images.length) {
      const cover = await loadThumbnail(video.thumbnail_url).catch(() => null);
      if (cover) images.push(cover);
    }
    let outcome: string;
    if (!images.length) {
      // Text alone cannot show violence; a person decides.
      const { data, error } = await db.rpc('record_video_moderation', {
        video_key: video.id, expected_claim: video.moderation_claimed_at, approved: false, flag_categories: ['no_frames'],
        flag_reason: 'No frames or cover image were available to check automatically.',
        flag_confidence: null, model_name: null, frame_count: 0,
      });
      if (error) throw error;
      outcome = data;
    } else {
      const { model, verdict } = await askClaude(video, images);
      const minConfidence = Number(Deno.env.get('MODERATION_MIN_CONFIDENCE') || '0.6');
      const decision = decide(verdict, Number.isFinite(minConfidence) ? minConfidence : 0.6);
      const { data, error } = await db.rpc('record_video_moderation', {
        video_key: video.id, expected_claim: video.moderation_claimed_at, approved: decision.approved, flag_categories: decision.categories,
        flag_reason: decision.reason, flag_confidence: decision.confidence, model_name: model, frame_count: images.length,
      });
      if (error) throw error;
      outcome = data;
    }
    // Frames are only needed for the check itself.
    if (paths.length) await db.storage.from(FRAMES_BUCKET).remove(paths).catch(() => {});
    return outcome;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Video moderation failed', video.id, message);
    const { data } = await db.rpc('release_video_moderation_claim', { video_key: video.id, failure: message, expected_claim: video.moderation_claimed_at });
    return data === 'flagged' ? 'flagged' : 'retry';
  }
}

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size) results.push(...await Promise.all(items.slice(i, i + size).map(run)));
  return results;
}

Deno.serve(async req => {
  const headers = corsForRequest(req);
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const db = createServiceClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const input = await req.json().catch(() => ({}));
  const videoId = typeof input.videoId === 'string' && UUID.test(input.videoId) ? input.videoId : null;
  if (input.videoId !== undefined && !videoId) return reply({ error: 'Invalid video' }, 400);

  const isWorker = await workerAuthorized(req, Deno.env.get('MODERATION_WORKER_SECRET'));
  if (!isWorker) {
    // App call: only the uploader can ask for their own video to be checked.
    if (!videoId) return reply({ error: 'Unauthorized' }, 401);
    const token = req.headers.get('authorization')?.replace(/^Bearer /i, '') || '';
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: 'Unauthorized' }, 401);
    const { data: owned } = await db.from('videos').select('user_id,moderation_status').eq('id', videoId).maybeSingle();
    if (!owned || owned.user_id !== auth.user.id) return reply({ error: 'Video not found' }, 404);
    if (owned.moderation_status !== 'pending') return reply({ status: owned.moderation_status });
  }

  // Without an API key the worker routes new uploads to manual review.
  if (isWorker && input.includeLegacy === true && !Deno.env.get('ANTHROPIC_API_KEY')) return reply({ error: 'Legacy backfill requires configured automated moderation' }, 409);

  const batch = Math.min(Math.max(Number.isInteger(input.batch) ? input.batch : 5, 1), 10);
  const { data: claimed, error: claimError } = await db.rpc('claim_videos_for_moderation', {
    video_key: videoId,
    batch_size: videoId ? 1 : batch,
    include_legacy: isWorker && input.includeLegacy === true,
    // The sweep leaves fresh uploads to the app for two minutes so their frames can arrive.
    min_pending_age: videoId ? '0 minutes' : '2 minutes',
  });
  if (claimError) {
    console.error('Moderation queue unavailable', claimError.message);
    return reply({ error: 'Moderation queue unavailable' }, 503);
  }
  const videos = (claimed || []) as ClaimedVideo[];
  if (!videos.length) return reply(videoId ? { status: 'pending' } : { checked: 0 });

  const outcomes = await inBatches(videos, 3, video => moderate(db, video));
  if (videoId) return reply({ status: outcomes[0] === 'retry' ? 'pending' : outcomes[0] });
  return reply({
    checked: videos.length,
    approved: outcomes.filter(o => o === 'approved').length,
    flagged: outcomes.filter(o => o === 'flagged').length,
    retry: outcomes.filter(o => o === 'retry').length,
  });
});
