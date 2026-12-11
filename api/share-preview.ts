// Public metadata only: anon credentials preserve the database's RLS policies.
export const config = { runtime: 'edge' };
const SITE = 'https://events.60secondsapp.io';
const FALLBACK = `${SITE}/og-default.png`;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const clip = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
function imageURL(value: unknown): string {
  try { const url = new URL(String(value)); return url.protocol === 'https:' ? url.href : FALLBACK; } catch { return FALLBACK; }
}
async function query(table: string, id: string, columns: string): Promise<any> {
  const base = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!base || !key) return null;
  const params = new URLSearchParams({ id: `eq.${id}`, select: columns, limit: '1' });
  const response = await fetch(`${base.replace(/\/$/, '')}/rest/v1/${table}?${params}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return null;
  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] : null;
}
export default async function handler(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const id = params.get('id') || '';
  const kind = params.get('kind');
  let title = '60Seconds', description = 'Discover events, buy tickets and reserve tables on 60Seconds.';
  let image = FALLBACK, canonical = SITE;
  if (UUID.test(id) && (kind === 'video' || kind === 'event')) {
    canonical = kind === 'video' ? `${SITE}/video/${id}` : `${SITE}/${id}`;
    try {
      const row = kind === 'video'
        ? await query('videos', id, 'id,title,event_name,description,thumbnail_url,location_name')
        : await query('events', id, 'id,event_name,description,image_url,location_name,start_date');
      if (row) {
        title = clip(row.event_name || row.title || title, 90);
        description = clip([row.location_name, row.description].filter(Boolean).join(' · ') || description, 200);
        image = imageURL(row.thumbnail_url || row.image_url);
      }
    } catch { /* A preview outage must still return a usable public card. */ }
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="description" content="${esc(description)}"><link rel="canonical" href="${esc(canonical)}">
<meta property="og:site_name" content="60Seconds"><meta property="og:type" content="website">
<meta property="og:url" content="${esc(canonical)}"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}"><meta property="og:image" content="${esc(image)}">
<meta property="og:image:alt" content="${esc(title)}"><meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image)}"></head><body><a href="${esc(canonical)}">${esc(title)}</a></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=300', Vary: 'User-Agent' } });
}
