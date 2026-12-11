// deliver-push: message building, Expo batching, and the handler against fake Supabase and Expo.
import { buildMessages, channelFor, chunk, settle, type PushJob } from '../deliver-push/push-batch.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const job = (id: string, user: string, category: string | null): PushJob =>
  ({ id, user_id: user, title: `T${id}`, body: `B${id}`, data: { kind: 'video', category }, category });

Deno.test('one message per device, on the channel of its setting', () => {
  const tokens = new Map([['u1', ['a', 'b']], ['u2', ['c']]]);
  const { messages, owners } = buildMessages([job('1', 'u1', 'social'), job('2', 'u2', 'sales'), job('3', 'u3', 'messages')], tokens);
  assert(messages.length === 3 && owners.map((o) => o.jobId).join() === '1,1,2', 'fan-out per device');
  assert(messages[0].channelId === 'social' && messages[2].channelId === 'sales', 'channel');
  assert(messages[0].data.pushId === '1' && messages[0].data.kind === 'video', 'payload kept for tap routing');
  assert(messages.every((m) => m.priority === 'high' && m.sound === 'default'), 'heads-up');
  assert(channelFor(job('4', 'u', 'weird')) === 'default' && channelFor({ ...job('5', 'u', null), data: { category: 'purchases' } }) === 'purchases', 'fallback channel');
});

Deno.test('Expo requests carry at most 100 messages', () => {
  const parts = chunk(Array.from({ length: 250 }, (_, i) => i));
  assert(parts.map((p) => p.length).join() === '100,100,50', 'chunks');
});

Deno.test('a job is delivered only when every device took it or is gone', () => {
  const jobs = [job('1', 'u1', 'social'), job('2', 'u2', 'social'), job('3', 'u3', 'social')];
  const owners = [{ jobId: '1', token: 'a' }, { jobId: '1', token: 'b' }, { jobId: '2', token: 'c' }];
  const r = settle(jobs, owners, [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }, { status: 'error', details: { error: 'MessageRateExceeded' } }]);
  assert(r.delivered.join() === '1,3', `delivered ${r.delivered}`);
  assert(r.retry.join() === '2' && r.deadTokens.join() === 'b', 'retry and dead tokens');
  assert(settle(jobs.slice(0, 1), owners.slice(0, 1), [undefined]).retry.join() === '1', 'no answer is retried');
});

// ---- handler against fakes ----
Deno.env.set('SUPABASE_URL', 'https://abc.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('PUSH_WORKER_SECRET', 'push-secret');

const fake = { jobs: [] as PushJob[], sent: [] as unknown[][], updates: [] as string[], deletes: [] as string[] };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/rest/v1/rpc/claim_push_jobs') { const out = fake.jobs; fake.jobs = []; return json(out); }
  if (url.pathname === '/rest/v1/push_devices' && request.method === 'GET') {
    return json([{ user_id: 'u1', token: 'ExponentPushToken[a]' }, { user_id: 'u1', token: 'ExponentPushToken[dead]' }]);
  }
  if (url.pathname === '/rest/v1/push_devices' && request.method === 'DELETE') { fake.deletes.push(url.search); return json(null); }
  if (url.pathname === '/rest/v1/push_outbox' && request.method === 'PATCH') { fake.updates.push(decodeURIComponent(url.search)); return json(null); }
  if (url.host === 'exp.host') {
    const batch = await request.json();
    fake.sent.push(batch);
    return json({ data: batch.map((m: { to: string }) => m.to.includes('dead') ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'x' }) });
  }
  return json({ error: `unexpected ${request.method} ${url.pathname}` }, 500);
}) as typeof fetch;

let handler: ((req: Request) => Promise<Response>) | undefined;
async function loadHandler() {
  if (!handler) {
    (Deno as unknown as { serve: unknown }).serve = (h: typeof handler) => { handler = h; };
    await import('../deliver-push/index.ts');
  }
  return handler!;
}

Deno.test('the worker refuses callers without the secret', async () => {
  const h = await loadHandler();
  assert((await h(new Request('http://x', { method: 'POST' }))).status === 401, 'unauthorised');
});

Deno.test('the worker sends to every phone, drops dead tokens and marks jobs delivered', async () => {
  const h = await loadHandler();
  fake.jobs = [job('11111111-1111-1111-1111-111111111111', 'u1', 'sales'), job('22222222-2222-2222-2222-222222222222', 'u2', 'social')];
  const res = await h(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer push-secret' } }));
  const body = await res.json();
  assert(body.delivered === 2 && body.removedDevices === 1, JSON.stringify(body));
  assert(fake.sent.length === 1 && fake.sent[0].length === 2, 'one Expo request for both devices');
  assert(fake.deletes[0].includes('dead'), 'dead token removed');
  assert(fake.updates.some((u) => u.includes('11111111') && u.includes('22222222')), 'both jobs marked in one update');
});
