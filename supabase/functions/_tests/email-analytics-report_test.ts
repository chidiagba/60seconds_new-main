// Runs the email-analytics-report handler against a fake Supabase and a fake Postmark.
import { unzipSync } from 'npm:fflate@0.8.2';
import report from './fixtures/analytics-report.json' with { type: 'json' };

type Fake = { userType: string; allow: boolean; rpcCalls: { name: string; auth: string; body: Record<string, unknown> }[]; mails: unknown[] };
const fake: Fake = { userType: 'business', allow: true, rpcCalls: [], mails: [] };

Deno.env.set('SUPABASE_URL', 'https://fake.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('POSTMARK_API_KEY', 'pm');

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/auth/v1/user') {
    return request.headers.get('authorization') === 'Bearer good' ? json({ id: '11111111-1111-1111-1111-111111111111', email: 'owner@club.com', aud: 'authenticated' }) : json({ msg: 'bad jwt' }, 401);
  }
  if (url.pathname === '/rest/v1/profiles') return json({ user_type: fake.userType, business_name: 'Club Lagos', full_name: 'Owner' });
  if (url.pathname.startsWith('/rest/v1/rpc/')) {
    const name = url.pathname.slice('/rest/v1/rpc/'.length);
    const body = await request.json();
    fake.rpcCalls.push({ name, auth: request.headers.get('authorization') || '', body });
    if (name === 'allow_service_request') return json(fake.allow);
    if (name === 'business_analytics') return json(report);
    if (name === 'business_sales_export') return json([{ order_number: 'A1', item: 'Hennessy', item_type: 'drink', quantity: 1, unit_price: 5000, line_total: 5000, currency: 'NGN' }]);
  }
  if (url.hostname === 'api.postmarkapp.com') {
    const messages = await request.json();
    fake.mails.push(...messages);
    return json(messages.map(() => ({ ErrorCode: 0 })));
  }
  return json({ error: `unexpected ${url}` }, 500);
}) as typeof fetch;

let handler: ((req: Request) => Promise<Response>) | undefined;
async function loadHandler() {
  if (!handler) {
    (Deno as unknown as { serve: unknown }).serve = (h: typeof handler) => { handler = h; };
    await import('../email-analytics-report/index.ts');
  }
  return handler!;
}

const call = async (body: unknown, token = 'good') => (await loadHandler())(new Request('https://fn/email-analytics-report', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://60secondsapp.io' }, body: JSON.stringify(body),
}));
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };

Deno.test('a business gets its report emailed as an Excel attachment', async () => {
  fake.rpcCalls = []; fake.mails = [];
  const res = await call({ preset: '30d', timeZone: 'Africa/Lagos', recipients: ['acct@firm.ng', 'owner@club.com'] });
  assert(res.status === 200, `status ${res.status} ${await res.clone().text()}`);
  assert((await res.json()).sent === 2, 'two recipients');
  const reportCall = fake.rpcCalls.find(c => c.name === 'business_analytics')!;
  assert(reportCall.auth === 'Bearer good', 'report runs as the caller, not the service role');
  assert(reportCall.body.tz === 'Africa/Lagos', 'time zone passed through');
  const days = (Date.parse(String(reportCall.body.period_end)) - Date.parse(String(reportCall.body.period_start))) / 86_400_000;
  assert(Math.round(days) === 30, 'period computed on the server');
  const mail = fake.mails[0] as { To: string; ReplyTo: string; Subject: string; Attachments: { Name: string; Content: string; ContentType: string }[] };
  assert(mail.ReplyTo === 'owner@club.com' && mail.Subject.startsWith('Club Lagos'), 'reply-to and subject');
  const file = mail.Attachments[0];
  assert(/^60seconds-report-30d-\d{4}-\d{2}-\d{2}\.xlsx$/.test(file.Name) && file.ContentType.includes('spreadsheetml'), 'xlsx attachment');
  const parts = unzipSync(Uint8Array.from(atob(file.Content), c => c.charCodeAt(0)));
  assert(new TextDecoder().decode(parts['xl/worksheets/sheet9.xml']).includes('Hennessy'), 'sales lines included');
});

Deno.test('bad requests are refused before anything is sent', async () => {
  fake.mails = [];
  assert((await call({ preset: '30d', recipients: ['a@b.com'] }, 'bad')).status === 401, 'bad token');
  assert((await call({ preset: '5y', recipients: ['a@b.com'] })).status === 400, 'unknown period');
  assert((await call({ preset: '30d', recipients: ['not-an-email'] })).status === 400, 'bad address');
  fake.userType = 'regular';
  assert((await call({ preset: '30d', recipients: ['a@b.com'] })).status === 403, 'not a business');
  fake.userType = 'business'; fake.allow = false;
  assert((await call({ preset: '30d', recipients: ['a@b.com'] })).status === 429, 'rate limited');
  fake.allow = true;
  assert(fake.mails.length === 0, 'no email sent');
  const options = await (await loadHandler())(new Request('https://fn', { method: 'OPTIONS', headers: { origin: 'https://60secondsapp.io' } }));
  assert(options.status === 200, 'preflight');
});
