// Reads an uploaded seating plan and returns the venue, its location, the layout name and the
// sections, plus published plans of the same venue already in the app. Nothing is saved here.
//
// POST { path, hint? } with the organiser's sign-in token. `path` is the picture in the
// seating-maps bucket, under "<user id>/". `hint` is optional text such as the event's venue.
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { sniffImage } from '../_shared/floor-plan-import.ts';
import { buildSeatingRequest, parseSeatingPlan } from '../_shared/seating-plan-import.ts';

const BUCKET = 'seating-maps';
const MAX_BYTES = 5 * 1024 * 1024;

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
  const uid = auth?.user?.id;
  if (!uid) return reply({ error: 'Sign in to add a seating plan' }, 401);

  let input: { path?: string; hint?: string };
  try { input = await req.json(); } catch { return reply({ error: 'Invalid request' }, 400); }
  const path = String(input.path || '');
  if (!path.startsWith(`${uid}/`) || path.includes('..') || path.length > 300) return reply({ error: 'Invalid picture' }, 400);

  const [{ data: profile }, { count: events }] = await Promise.all([
    db.from('profiles').select('user_type').eq('id', uid).maybeSingle(),
    db.from('events').select('id', { count: 'exact', head: true }).or(`user_id.eq.${uid},business_id.eq.${uid}`),
  ]);
  if (profile?.user_type !== 'business' && !events) return reply({ error: 'Create an event or a business profile to add seating plans' }, 403);
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return reply({ error: 'Reading pictures is not set up yet' }, 503);

  const { data: blob, error: downloadError } = await db.storage.from(BUCKET).download(path);
  if (downloadError || !blob) return reply({ error: 'Picture not found' }, 404);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mediaType = sniffImage(bytes);
  if (!mediaType) return reply({ error: 'Use a JPEG, PNG or WebP picture' }, 415);
  if (bytes.length > MAX_BYTES) return reply({ error: 'Choose a picture smaller than 5 MB' }, 413);

  const model = Deno.env.get('SEATING_PLAN_MODEL') || Deno.env.get('FLOOR_PLAN_MODEL') || 'claude-sonnet-5-5';
  let plan;
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildSeatingRequest(model, { mediaType, base64: encodeBase64(bytes) }, String(input.hint || ''))),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) return reply({ error: 'Could not read the picture right now. Please try again.' }, 502);
    plan = parseSeatingPlan(await response.json());
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith('Could not read') ? error.message : 'Could not read the picture right now. Please try again.';
    return reply({ error: message }, 502);
  }

  // Plans of the same venue that other organisers already published.
  const { data: matches } = plan.venueName
    ? await db.rpc('search_seating_maps', { query: plan.venueName, near_city: plan.city || null, max_results: 5 })
    : { data: [] };
  return reply({ ...plan, matches: (matches ?? []).filter((m: { score: number }) => m.score > 0) });
});
