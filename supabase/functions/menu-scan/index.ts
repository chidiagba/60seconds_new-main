// Reads photos of a business's printed menu and returns draft menu items.
// Nothing is saved here: the business reviews and edits the items in the app first.
//   POST { paths: ["<user id>/<name>.jpg", ...] }  with the business's sign-in token
//   → { currency, items: [{ name, description, price, section, type }], notes }
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { allowRequest } from '../_shared/rate-limit.ts';
import { buildMenuRequest, parseMenuResponse, validScanPaths, type MenuImage } from '../_shared/menu-extraction.ts';

const BUCKET = 'menu-scans';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const mediaType = (path: string) => /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg';

Deno.serve(async req => {
  const headers = { ...corsForRequest(req), 'Cache-Control': 'no-store' };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const db = createServiceClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = req.headers.get('authorization')?.replace(/^Bearer /i, '') || '';
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user) return reply({ error: 'Sign in to import a menu' }, 401);
  const { data: profile } = await db.from('profiles').select('user_type').eq('id', auth.user.id).maybeSingle();
  if (profile?.user_type !== 'business') return reply({ error: 'Menu import is for business accounts' }, 403);

  const input = await req.json().catch(() => ({}));
  const paths = validScanPaths(input.paths, auth.user.id);
  if (!paths) return reply({ error: 'Choose 1 to 5 menu photos' }, 400);
  const cleanUp = () => db.storage.from(BUCKET).remove(paths).catch(() => {});

  try {
    if (!await allowRequest(db, req, 'menu-scan', auth.user.id, 10, false)) {
      await cleanUp();
      return reply({ error: 'Too many menu imports. Try again in a few minutes.' }, 429);
    }
    if (!Deno.env.get('ANTHROPIC_API_KEY')) { await cleanUp(); return reply({ error: 'Menu import is not set up yet' }, 503); }

    const images: MenuImage[] = [];
    for (const path of paths) {
      const { data: blob, error } = await db.storage.from(BUCKET).download(path);
      if (error || !blob) { await cleanUp(); return reply({ error: 'A photo could not be read. Please upload it again.' }, 400); }
      if (blob.size > MAX_IMAGE_BYTES) { await cleanUp(); return reply({ error: 'A photo is too large. Use photos under 5 MB.' }, 413); }
      images.push({ mediaType: mediaType(path), base64: encodeBase64(new Uint8Array(await blob.arrayBuffer())) });
    }

    const model = Deno.env.get('MENU_SCAN_MODEL') || 'claude-sonnet-5-5';
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(buildMenuRequest(model, images)),
      signal: AbortSignal.timeout(120_000),
    });
    await cleanUp();
    if (!response.ok) {
      console.error('Menu scan model error', response.status, (await response.text()).slice(0, 300));
      return reply({ error: 'The menu could not be read right now. Please try again.' }, 502);
    }
    const menu = parseMenuResponse(await response.json());
    if (!menu.items.length) return reply({ error: 'No menu items were found. Try a sharper, well-lit photo of the whole menu.' }, 422);
    return reply(menu);
  } catch (error) {
    await cleanUp();
    console.error('Menu scan failed', error);
    return reply({ error: 'The menu could not be read. Please try again.' }, 500);
  }
});
