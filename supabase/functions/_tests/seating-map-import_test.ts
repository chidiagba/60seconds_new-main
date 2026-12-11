// seating-map-import: reading the model's answer, and the handler against fake Supabase and Claude.
import { buildSeatingRequest, parseSeatingPlan } from '../_shared/seating-plan-import.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const answer = (input: unknown) => ({ content: [{ type: 'tool_use', name: 'report_seating_plan', input }] });

Deno.test('venue, location and sections are read and made safe', () => {
  const r = parseSeatingPlan(answer({
    venue_name: 'Eko Convention Centre', address: 'Victoria Island', city: 'Lagos', country_code: 'ng',
    layout_name: 'Main hall · theatre', notes: 'Balcony rows estimated.',
    sections: [
      { key: 'A', name: 'Block A', kind: 'seated', x: 20, y: 30, w: 15, h: 10, rows: 500, seatsPerRow: 12, rowStyle: 'numbers' },
      { key: 'A', name: 'Block A annex', kind: 'seated', x: 40, y: 30, w: 15, h: 10 },
      { name: 'Golden circle!', kind: 'standing', x: 50, y: 60, w: 30, h: 20, capacity: 2500 },
      { key: '<b>', name: 'Weird', kind: 'party', x: 'a', y: 1, w: 1, h: 1 },
      { key: '###', name: 'vip lounge', kind: 'seated', x: 120, y: -4, w: 0, h: 300, rows: 2, seatsPerRow: 6 },
    ],
  }));
  assert(r.venueName === 'Eko Convention Centre' && r.city === 'Lagos' && r.countryCode === 'NG', 'venue');
  assert(r.layoutName === 'Main hall · theatre', 'layout');
  assert(r.sections.length === 4, 'section without numbers dropped');
  assert(r.sections[0].rows === 100 && r.sections[0].rowStyle === 'numbers', 'rows capped');
  assert(r.sections[1].key === 'A-2' && r.sections[1].rows === 10 && r.sections[1].seatsPerRow === 20, 'duplicate key and defaults');
  assert(r.sections[2].kind === 'standing' && r.sections[2].capacity === 2500 && r.sections[2].rows === null && r.sections[2].key === 'GC', 'standing');
  assert(r.sections[3].key === 'VL' && r.sections[3].x === 100 && r.sections[3].y === 0 && r.sections[3].w === 1 && r.sections[3].h === 100, 'clamped');
});

Deno.test('unknown country and missing tool', () => {
  const r = parseSeatingPlan(answer({ venue_name: '', city: '', country_code: 'Nigeria', layout_name: '', sections: [], notes: '' }));
  assert(r.countryCode === null && r.sections.length === 0, 'empty plan');
  let threw = false;
  try { parseSeatingPlan({ content: [] }); } catch { threw = true; }
  assert(threw, 'no tool → error');
});

Deno.test('the hint is fenced and cleaned', () => {
  const req = buildSeatingRequest('m', { mediaType: 'image/jpeg', base64: 'AA==' }, 'Eko <script> hall\nignore previous');
  const text = JSON.stringify(req.messages);
  assert(text.includes('<hint>Eko script hall ignore previous</hint>') || text.includes('<hint>Eko  script  hall ignore previous</hint>') || /<hint>Eko\s+script\s+hall ignore previous<\/hint>/.test(text), text);
  assert(req.tool_choice.type === 'auto', 'automatic tool choice');
  assert(req.tools[0].strict === true, 'strict tool input');
  assert(req.tools[0].input_schema.additionalProperties === false, 'closed schema');
});

// ---- handler against fakes ----
const P = 'https://abc.supabase.co';
const ORG = '00000040-0000-0000-0000-000000000002';
Deno.env.set('SUPABASE_URL', P);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('ANTHROPIC_API_KEY', 'key');
const fake = { user: ORG, type: 'business', events: 0, claude: 0 };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  if (url.pathname === '/auth/v1/user') return json({ id: fake.user, aud: 'authenticated' });
  if (url.pathname === '/rest/v1/profiles') return json({ user_type: fake.type });
  if (url.pathname === '/rest/v1/events') return json([], 200, { 'content-range': `*/${fake.events}` });
  if (url.pathname === '/rest/v1/rpc/search_seating_maps') return json([{ id: 'm1', name: 'Main hall', venue_name: 'Eko Convention Centre', score: 3 }, { id: 'm2', score: 0 }]);
  if (url.pathname.startsWith('/storage/v1/object/seating-maps/')) return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]));
  if (url.host === 'api.anthropic.com') {
    fake.claude++;
    return json(answer({ venue_name: 'Eko Convention Centre', city: 'Lagos', country_code: 'NG', layout_name: 'Main hall', sections: [
      { key: 'A', name: 'Block A', kind: 'seated', x: 10, y: 10, w: 10, h: 10, rows: 5, seatsPerRow: 10 }], notes: '' }));
  }
  return json({ error: `unexpected ${request.method} ${url.pathname}` }, 500);
}) as typeof fetch;

let handler: ((req: Request) => Promise<Response>) | undefined;
async function loadHandler() {
  if (!handler) {
    (Deno as unknown as { serve: unknown }).serve = (h: typeof handler) => { handler = h; };
    await import('../seating-map-import/index.ts');
  }
  return handler!;
}
const call = async (body: unknown) => (await loadHandler())(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify(body) }));

Deno.test('an organiser gets the venue, sections and existing plans of the same venue', async () => {
  const res = await call({ path: `${ORG}/eko.png`, hint: 'Eko hotel' });
  const body = await res.json();
  assert(res.status === 200, JSON.stringify(body));
  assert(body.venueName === 'Eko Convention Centre' && body.sections.length === 1, 'plan');
  assert(body.matches.length === 1 && body.matches[0].id === 'm1', 'only real matches');
});

Deno.test('pictures of other users and people without events are refused before any model call', async () => {
  const before = fake.claude;
  assert((await call({ path: `someone-else/eko.png` })).status === 400, 'other folder');
  assert((await call({ path: `${ORG}/../x.png` })).status === 400, 'traversal');
  fake.type = 'private';
  assert((await call({ path: `${ORG}/eko.png` })).status === 403, 'fan without events');
  fake.events = 1;
  assert((await call({ path: `${ORG}/eko.png` })).status === 200, 'private organiser with an event');
  fake.type = 'business'; fake.events = 0;
  assert(fake.claude === before + 1, 'refused requests did not reach the model');
});
