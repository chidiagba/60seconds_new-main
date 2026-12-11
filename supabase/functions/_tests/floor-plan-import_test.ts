// floor-plan-import: reading the model's answer, and the handler against fake Supabase and Claude.
import { buildFloorPlanRequest, parseFloorPlan, sniffImage } from '../_shared/floor-plan-import.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const answer = (input: unknown) => ({ content: [{ type: 'tool_use', name: 'report_floor_plan', input }] });

Deno.test('tables land inside the plan with unique names', () => {
  const r = parseFloorPlan(answer({
    tables: [
      { name: 'VIP 1', x: -5, y: 120, shape: 'round', seats: 99 },
      { name: '', x: 40, y: 40, shape: 'hexagon', seats: 4 },
      { name: 'T1', x: 50, y: 50, shape: 'booth', seats: 6 },   // clashes with an existing table
      { name: 'Broken', x: 'left', y: 5, shape: 'square', seats: 2 },
    ],
    landmarks: [
      { kind: 'bar', x: 90, y: 10, w: 15, h: 8 },
      { kind: 'helipad', x: 1, y: 1, w: 5, h: 5 },
      { kind: 'stage', label: 'Main <stage>', x: 50, y: 4, w: 140, h: 1 },
    ],
    notes: 'Two tables near the window were hard to see.',
  }), ['T1']);
  assert(r.tables.length === 3, 'invalid table dropped');
  assert(r.tables[0].x === 3 && r.tables[0].y === 97 && r.tables[0].seats === 40, 'clamped');
  assert(r.tables[1].shape === 'square' && r.tables[1].name === 'T2', 'unknown shape and missing name');
  assert(r.tables[2].name === 'T3', `clashing name renamed: ${r.tables[2].name}`);
  assert(r.features.length === 2 && r.features[0].label === 'BAR', 'landmarks');
  assert(r.features[1].label === 'MAIN STAGE' && r.features[1].w === 100 && r.features[1].h === 2, 'landmark cleaned');
  assert(r.notes.startsWith('Two tables'), 'notes');
});

Deno.test('an answer without the tool is an error', () => {
  let threw = false;
  try { parseFloorPlan({ content: [{ type: 'text', text: 'hi' }] }); } catch { threw = true; }
  assert(threw, 'should throw');
});

Deno.test('the request forces the tool and treats existing names as data', () => {
  const req = buildFloorPlanRequest('m', { mediaType: 'image/png', base64: 'AA==' }, ['VIP <1>']);
  assert(req.tool_choice.type === 'auto', 'automatic tool choice');
  assert(req.tools[0].strict === true, 'strict tool input');
  assert(req.tools[0].input_schema.additionalProperties === false, 'closed schema');
  assert(JSON.stringify(req.messages).includes('VIP 1') && !JSON.stringify(req.messages).includes('<1>'), 'names cleaned');
});

Deno.test('only JPEG, PNG and WebP are sent', () => {
  assert(sniffImage(new Uint8Array([0xff, 0xd8, 0xff])) === 'image/jpeg', 'jpeg');
  assert(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) === 'image/png', 'png');
  assert(sniffImage(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])) === 'image/webp', 'webp');
  assert(sniffImage(new TextEncoder().encode('<svg>')) === null, 'other refused');
});

// ---- handler against fakes ----
const P = 'https://abc.supabase.co';
const VENUE = '00000020-0000-0000-0000-000000000001';
const AREA = '00000022-0000-0000-0000-000000000002';
Deno.env.set('SUPABASE_URL', P);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('ANTHROPIC_API_KEY', 'key');
const fake = { user: VENUE, claudeCalls: 0 };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/auth/v1/user') return json({ id: fake.user, aud: 'authenticated' });
  if (url.pathname === '/rest/v1/venue_areas') return json({ id: AREA, venue_id: VENUE });
  if (url.pathname === '/rest/v1/profiles') return json({ id: VENUE, user_type: 'business' });
  if (url.pathname === '/rest/v1/venue_tables') return json([{ name: 'T1' }]);
  if (url.pathname.startsWith('/storage/v1/object/table-images/')) {
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
  }
  if (url.host === 'api.anthropic.com') {
    fake.claudeCalls++;
    return json(answer({ tables: [{ name: '', x: 20, y: 30, shape: 'round', seats: 4 }], landmarks: [], notes: '' }));
  }
  return json({ error: `unexpected ${request.method} ${url.pathname}` }, 500);
}) as typeof fetch;

let handler: ((req: Request) => Promise<Response>) | undefined;
async function loadHandler() {
  if (!handler) {
    (Deno as unknown as { serve: unknown }).serve = (h: typeof handler) => { handler = h; };
    await import('../floor-plan-import/index.ts');
  }
  return handler!;
}
const call = async (body: unknown) => (await loadHandler())(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer user-token' }, body: JSON.stringify(body) }));

Deno.test('the venue gets the tables read from its picture', async () => {
  const res = await call({ areaId: AREA, path: `${VENUE}/floors/${AREA}/plan.jpg` });
  const body = await res.json();
  assert(res.status === 200, JSON.stringify(body));
  assert(body.tables.length === 1 && body.tables[0].name === 'T2', 'existing T1 not reused');
});

Deno.test('another business cannot use the floor, and paths stay in the venue folder', async () => {
  fake.user = '00000020-0000-0000-0000-000000000002';
  assert((await call({ areaId: AREA, path: `${VENUE}/floors/x.jpg` })).status === 403, 'other business refused');
  fake.user = VENUE;
  const before = fake.claudeCalls;
  assert((await call({ areaId: AREA, path: `someone/floors/x.jpg` })).status === 400, 'foreign path refused');
  assert((await call({ areaId: AREA, path: `${VENUE}/floors/../../x.jpg` })).status === 400, 'traversal refused');
  assert((await call({ areaId: 'nope', path: `${VENUE}/floors/x.jpg` })).status === 400, 'bad id refused');
  assert(fake.claudeCalls === before, 'no model calls for refused requests');
});
