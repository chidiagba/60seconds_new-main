// Reads an uploaded picture of a venue's table layout and returns tables and landmarks
// for the business to review on its floor plan. Nothing is saved here: the app saves
// what the business accepts, through the usual row-level security.
//
// POST { areaId, path } with the business's sign-in token. `path` is the picture in the
// table-images bucket, under "<venueId>/floors/".
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { buildFloorPlanRequest, parseFloorPlan, sniffImage } from '../_shared/floor-plan-import.ts';

const BUCKET = 'table-images';
const MAX_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

Deno.serve(async (req) => {
  const cors = corsForRequest(req);
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const db = createServiceClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = req.headers.get('authorization')?.replace(/^Bearer /i, '') || '';
  const { data: auth } = await db.auth.getUser(token);
  if (!auth?.user) return reply({ error: 'Sign in to import a floor plan' }, 401);

  let input: { areaId?: string; path?: string };
  try { input = await req.json(); } catch { return reply({ error: 'Invalid request' }, 400); }
  const areaId = String(input.areaId || '');
  const path = String(input.path || '');
  if (!UUID.test(areaId)) return reply({ error: 'Invalid floor' }, 400);

  const { data: area } = await db.from('venue_areas').select('id, venue_id').eq('id', areaId).maybeSingle();
  const { data: venue } = area ? await db.from('profiles').select('id, user_type').eq('id', area.venue_id).maybeSingle() : { data: null };
  if (!area || !venue || venue.id !== auth.user.id || venue.user_type !== 'business') {
    return reply({ error: 'Only the venue can import its floor plan' }, 403);
  }
  if (!path.startsWith(`${area.venue_id}/floors/`) || path.includes('..') || path.length > 300) {
    return reply({ error: 'Invalid picture' }, 400);
  }
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return reply({ error: 'Reading pictures is not set up yet' }, 503);

  const { data: blob, error: downloadError } = await db.storage.from(BUCKET).download(path);
  if (downloadError || !blob) return reply({ error: 'Picture not found' }, 404);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mediaType = sniffImage(bytes);
  if (!mediaType) return reply({ error: 'Use a JPEG, PNG or WebP picture' }, 415);
  if (bytes.length > MAX_BYTES) return reply({ error: 'Choose a picture smaller than 5 MB' }, 413);

  const { data: existing } = await db.from('venue_tables').select('name').eq('area_id', areaId);
  const names = (existing ?? []).map((t: { name: string }) => t.name);
  const model = Deno.env.get('FLOOR_PLAN_MODEL') || 'claude-sonnet-5-5';
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildFloorPlanRequest(model, { mediaType, base64: encodeBase64(bytes) }, names)),
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) return reply({ error: 'Could not read the picture right now. Please try again.' }, 502);
    return reply(parseFloorPlan(await response.json(), names));
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith('Could not read') ? error.message : 'Could not read the picture right now. Please try again.';
    return reply({ error: message }, 502);
  }
});
