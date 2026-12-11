import { sendEmail, EmailRejected } from '../_shared/send-email.ts';
import { parseRecipients, reportEmail } from '../email-analytics-report/report-email.ts';
import { buildAnalyticsWorkbook } from '../../../utils/analytics-workbook.ts';
import { toBase64 } from '../../../utils/xlsx-writer.ts';
import { unzipSync } from 'npm:fflate@0.8.2';
import fixture from './fixtures/analytics-report.json' with { type: 'json' };

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const attachment = { name: 'r.xlsx', base64: 'UEsDBA==', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

function capture(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = ((url: string, init: RequestInit) => { calls.push({ url, init }); return Promise.resolve(new Response(JSON.stringify(body), { status })); }) as typeof fetch;
  return { calls, fetcher };
}

Deno.test('recipients are checked, de-duplicated and capped', () => {
  const ok = parseRecipients(['Owner@Club.com', 'owner@club.com ', 'acct@firm.ng']);
  assert(ok.ok && ok.list.join() === 'owner@club.com,acct@firm.ng', 'dedupe and lower-case');
  assert(!parseRecipients([]).ok, 'empty rejected');
  assert(!parseRecipients(['a@b.com', 'c@d.com', 'e@f.com', 'g@h.com', 'i@j.com', 'k@l.com']).ok, 'more than five rejected');
  assert(!parseRecipients(['someone@bad']).ok, 'no domain rejected');
  assert(!parseRecipients(['x@y.com\nBcc: z@w.com']).ok, 'header injection rejected');
  assert(parseRecipients('a@b.com, c@d.com').ok, 'comma separated string accepted');
});

Deno.test('Postmark: one message per recipient with the attachment and reply-to', async () => {
  Deno.env.delete('GUEST_EMAIL_PROVIDER');
  Deno.env.set('POSTMARK_API_KEY', 'pm');
  const { calls, fetcher } = capture(200, [{ ErrorCode: 0 }, { ErrorCode: 0 }]);
  await sendEmail({ to: ['a@b.com', 'c@d.com'], replyTo: 'owner@club.com', subject: 'S', html: '<p>h</p>', text: 't', attachments: [attachment] }, fetcher);
  assert(calls[0].url === 'https://api.postmarkapp.com/email/batch', 'batch endpoint');
  const body = JSON.parse(String(calls[0].init.body));
  assert(body.length === 2 && body[1].To === 'c@d.com' && body[0].ReplyTo === 'owner@club.com', 'one message each');
  assert(body[0].Attachments[0].Name === 'r.xlsx' && body[0].Attachments[0].Content === 'UEsDBA==', 'attachment');
});

Deno.test('Postmark: a rejected message is reported as rejected', async () => {
  const { fetcher } = capture(422, { ErrorCode: 300, Message: 'Invalid email' });
  let error: unknown;
  try { await sendEmail({ to: ['a@b.com'], subject: 'S', html: '', text: '' }, fetcher); } catch (e) { error = e; }
  assert(error instanceof EmailRejected, 'EmailRejected');
  const partial = capture(200, [{ ErrorCode: 0 }, { ErrorCode: 406 }]);
  error = undefined;
  try { await sendEmail({ to: ['a@b.com', 'c@d.com'], subject: 'S', html: '', text: '' }, partial.fetcher); } catch (e) { error = e; }
  assert(error, 'a failed message in a batch is not ignored');
});

Deno.test('SendGrid: separate personalizations and the attachment', async () => {
  Deno.env.set('GUEST_EMAIL_PROVIDER', 'sendgrid');
  const { calls, fetcher } = capture(202, {});
  await sendEmail({ to: ['a@b.com', 'c@d.com'], replyTo: 'owner@club.com', subject: 'S', html: 'h', text: 't', attachments: [attachment] }, fetcher);
  const body = JSON.parse(String(calls[0].init.body));
  assert(calls[0].url.includes('sendgrid') && body.personalizations.length === 2, 'two personalizations');
  assert(body.reply_to.email === 'owner@club.com' && body.attachments[0].filename === 'r.xlsx' && body.attachments[0].disposition === 'attachment', 'attachment');
  Deno.env.delete('GUEST_EMAIL_PROVIDER');
});

Deno.test('the workbook builds in Deno and survives base64', async () => {
  const report = structuredClone(fixture);
  const bytes = buildAnalyticsWorkbook(report, { businessName: 'Club', periodLabel: 'Last 30 days' }, []);
  const b64 = toBase64(bytes);
  const back = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  assert(back.length === bytes.length && back.every((v, i) => v === bytes[i]), 'base64 round trip');
  const files = unzipSync(back);
  assert(files['xl/workbook.xml'] && files['xl/worksheets/sheet9.xml'], 'nine sheets with sales lines');
  const mail = reportEmail({ businessName: 'Club <b>', periodLabel: 'Last 30 days', timeZone: 'Africa/Lagos', report, linesIncluded: false, lineCount: 0,
    currencies: [{ currency: 'NGN', gross: 1000, net: 961.54, orders: 2, change: null }] });
  assert(mail.html.includes('Club &lt;b&gt;') && !mail.html.includes('<b>'), 'html escaped');
  assert(mail.text.includes('NGN') && mail.text.includes('too large'), 'text summary');
});
