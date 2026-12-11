// moderation-admin: which files are deleted, and the handler against a fake Supabase.
import { groupByBucket, storageObject } from '../moderation-admin/storage-files.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const P = 'https://abc.supabase.co';

const U = '0000000c-0000-0000-0000-000000000001';
Deno.test('only the uploader\'s own video and cover objects are deletable', () => {
  const v = (url: string, kind: 'video' | 'thumbnail' = 'video') => storageObject({ url, kind }, P, U);
  assert(JSON.stringify(v(`${P}/storage/v1/object/public/videos/${U}/a%20b.mp4`)) === `{"bucket":"videos","path":"${U}/a b.mp4"}`, 'public URL');
  assert(v(`${P}/storage/v1/object/sign/images/thumbnails/${U}_1.jpg?token=x`, 'thumbnail')?.bucket === 'images', 'signed cover URL');
  assert(v(`${U}/d.mp4`)?.bucket === 'videos', 'bare video path');
  assert(v(`thumbnails/${U}_e.jpg`, 'thumbnail')?.bucket === 'images', 'bare cover path goes to images');
  assert(v(`${P}/storage/v1/object/public/videos/someone-else/x.mp4`) === null, 'another user\'s video refused');
  assert(v(`${P}/storage/v1/object/public/images/event-flyers/${U}_1.jpg`, 'thumbnail') === null, 'event flyers are not covers');
  assert(v(`${P}/storage/v1/object/public/images/thumbnails/other_1.jpg`, 'thumbnail') === null, 'another user\'s cover refused');
  assert(v(`https://evil.example/storage/v1/object/public/videos/${U}/x.mp4`) === null, 'other host refused');
  assert(v(`${P}/storage/v1/object/public/avatars/${U}/x.png`) === null, 'other bucket refused');
  assert(v(`${P}/storage/v1/object/public/videos/${U}/../other/x`) === null && v(`${U}/../x.mp4`) === null, 'traversal refused');
  assert(v('file:///tmp/x.mp4') === null && v('') === null, 'local or empty refused');
  const groups = groupByBucket([
    { url: `${P}/storage/v1/object/public/videos/${U}/1.mp4`, kind: 'video' },
    { url: `${U}/1.mp4`, kind: 'video' },
    { url: `${P}/storage/v1/object/public/images/thumbnails/${U}_1.jpg`, kind: 'thumbnail' },
  ], P, U);
  assert(groups.get('videos')?.length === 1 && groups.get('images')?.length === 1, 'grouped without duplicates');
});

// ---- handler against fakes ----
Deno.env.set('SUPABASE_URL', P);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('MODERATION_WORKER_SECRET', 'worker-secret');

const fake = {
  decide: { status: 200, body: {} as unknown },
  removed: [] as { bucket: string; paths: string[] }[],
  recorded: [] as Record<string, unknown>[],
  rpcAuth: [] as string[],
  toDelete: [] as unknown[],
};
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/auth/v1/user') {
    return request.headers.get('authorization') === 'Bearer admin-token' ? json({ id: 'a', email: 'admin@x.test', aud: 'authenticated' }) : json({ msg: 'bad' }, 401);
  }
  if (url.pathname === '/rest/v1/rpc/moderation_decide') {
    fake.rpcAuth.push(request.headers.get('authorization') || '');
    return json(fake.decide.body, fake.decide.status);
  }
  if (url.pathname === '/rest/v1/rpc/record_moderation_file_deletion') { fake.recorded.push(await request.json()); return json(null); }
  if (url.pathname === '/rest/v1/rpc/moderation_files_to_delete') return json(fake.toDelete);
  const remove = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)$/);
  if (remove && request.method === 'DELETE') {
    const body = await request.json();
    fake.removed.push({ bucket: remove[1], paths: body.prefixes });
    return json(body.prefixes.map((name: string) => ({ name })));
  }
  return json({ error: `unexpected ${request.method} ${url.pathname}` }, 500);
}) as typeof fetch;

let handler: ((req: Request) => Promise<Response>) | undefined;
async function loadHandler() {
  if (!handler) {
    (Deno as unknown as { serve: unknown }).serve = (h: typeof handler) => { handler = h; };
    await import('../moderation-admin/index.ts');
  }
  return handler!;
}
const call = async (body: unknown, token = 'admin-token') => (await loadHandler())(new Request('https://fn/moderation-admin', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://60secondsapp.io' }, body: JSON.stringify(body),
}));
const VID = '0000000d-0000-0000-0000-000000000002';

Deno.test('reject: decision as the admin, then the files are deleted and recorded', async () => {
  fake.removed = []; fake.recorded = []; fake.rpcAuth = [];
  fake.decide = { status: 200, body: { status: 'removed', userId: U, files: [
    { url: `${P}/storage/v1/object/public/videos/${U}/2.mp4`, kind: 'video' },
    { url: `${P}/storage/v1/object/public/images/thumbnails/${U}_2.jpg`, kind: 'thumbnail' },
    { url: 'https://cdn.elsewhere.example/2.mp4', kind: 'video' },
  ] } };
  const res = await call({ action: 'reject', videoId: VID, note: 'Violence' });
  const body = await res.json();
  assert(res.status === 200 && body.status === 'removed' && body.filesDeleted === true, `reject reply ${res.status} ${JSON.stringify(body)}`);
  assert(fake.rpcAuth[0] === 'Bearer admin-token', 'decision must run with the admin\'s own token');
  assert(JSON.stringify(fake.removed) === JSON.stringify([{ bucket: 'videos', paths: [`${U}/2.mp4`] }, { bucket: 'images', paths: [`thumbnails/${U}_2.jpg`] }]), `removed ${JSON.stringify(fake.removed)}`);
  assert(fake.recorded.length === 1 && fake.recorded[0].failure === null, 'deletion recorded');
});

Deno.test('approve deletes nothing; non-admins and bad input are refused', async () => {
  fake.removed = [];
  fake.decide = { status: 200, body: { status: 'approved', files: [] } };
  const ok = await call({ action: 'approve', videoId: VID });
  assert(ok.status === 200 && (await ok.json()).status === 'approved' && fake.removed.length === 0, 'approve');
  fake.decide = { status: 400, body: { code: '42501', message: 'Only moderation admins can review videos' } };
  const denied = await call({ action: 'reject', videoId: VID });
  assert(denied.status === 403 && fake.removed.length === 0, `non-admin ${denied.status}`);
  assert((await call({ action: 'reject', videoId: VID }, 'stolen')).status === 401, 'bad token');
  assert((await call({ action: 'delete', videoId: VID })).status === 400, 'unknown action');
  assert((await call({ action: 'approve', videoId: 'x' })).status === 400, 'bad id');
  const worker = await call({ action: 'reject', videoId: VID }, 'worker-secret');
  assert(worker.status === 400, 'worker cannot decide');
});

Deno.test('purge deletes files of videos rejected in the dashboard', async () => {
  fake.removed = []; fake.recorded = [];
  fake.toDelete = [{ video_id: VID, user_id: U, files: [{ url: `${U}/9.mp4`, kind: 'video' }] }];
  const res = await call({ action: 'purge' }, 'worker-secret');
  const body = await res.json();
  assert(res.status === 200 && body.deleted === 1 && body.failed === 0, JSON.stringify(body));
  assert(fake.removed[0].bucket === 'videos' && fake.removed[0].paths[0] === `${U}/9.mp4`, 'purged object');
});
