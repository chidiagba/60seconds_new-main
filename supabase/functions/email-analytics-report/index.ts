// Emails a business its analytics report as an Excel file.
//
// Called by the app with the business's sign-in token and
//   { preset: '7d' | '30d' | '90d' | '12m', timeZone, recipients: string[] }.
// The report is built here from the database, with the caller's own permissions,
// rather than accepted from the app, so the function cannot be used to send
// arbitrary files. Recipients are limited and sends are rate limited.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { allowRequest } from '../_shared/rate-limit.ts';
import { EmailRejected, sendEmail } from '../_shared/send-email.ts';
import { PERIOD_PRESETS, currenciesBySales, periodRange, percentChange, type AnalyticsReport, type PeriodPreset } from '../../../utils/business-analytics.ts';
import { buildAnalyticsWorkbook, workbookFileName } from '../../../utils/analytics-workbook.ts';
import { XLSX_MIME, toBase64 } from '../../../utils/xlsx-writer.ts';
import { parseRecipients, reportEmail, MAX_ATTACHMENT_BASE64 } from './report-email.ts';

Deno.serve(async req => {
  const headers = corsForRequest(req);
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  if (!token) return reply({ error: 'Please sign in again.' }, 401);
  const url = Deno.env.get('SUPABASE_URL')!;
  const db = createServiceClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: auth, error: authError } = await db.auth.getUser(token);
  const user = auth?.user;
  if (authError || !user) return reply({ error: 'Please sign in again.' }, 401);

  const input = await req.json().catch(() => ({}));
  const preset = PERIOD_PRESETS.find(p => p.id === input.preset)?.id as PeriodPreset | undefined;
  if (!preset) return reply({ error: 'Choose a period.' }, 400);
  let timeZone = 'UTC';
  try { if (typeof input.timeZone === 'string' && input.timeZone.length < 64) timeZone = new Intl.DateTimeFormat('en', { timeZone: input.timeZone }).resolvedOptions().timeZone; } catch { /* keep UTC */ }
  const recipients = parseRecipients(input.recipients);
  if (!recipients.ok) return reply({ error: recipients.error }, 400);

  const { data: profile } = await db.from('profiles').select('user_type,business_name,full_name').eq('id', user.id).maybeSingle();
  if (profile?.user_type !== 'business') return reply({ error: 'Analytics are available for business accounts.' }, 403);
  if (!(await allowRequest(db, req, 'analytics-email', user.id, 5))) return reply({ error: 'Too many reports sent. Try again in a few minutes.' }, 429);

  // Run the reports as the caller, so the database applies the same rules as in the app.
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false },
  });
  const now = new Date();
  const { start, end } = periodRange(preset, now);
  const args = { period_start: start.toISOString(), period_end: end.toISOString(), tz: timeZone };
  const [reportResult, linesResult] = await Promise.all([asUser.rpc('business_analytics', args), asUser.rpc('business_sales_export', args)]);
  if (reportResult.error || linesResult.error) {
    console.error('analytics email: report failed', reportResult.error || linesResult.error);
    return reply({ error: 'The report could not be created.' }, 500);
  }
  const report = reportResult.data as AnalyticsReport;
  const lines = (linesResult.data || []) as Record<string, unknown>[];
  const periodLabel = `Last ${PERIOD_PRESETS.find(p => p.id === preset)!.label}`;
  const businessName = profile.business_name || profile.full_name || null;

  let base64 = toBase64(buildAnalyticsWorkbook(report, { businessName, periodLabel }, lines));
  let linesIncluded = true;
  if (base64.length > MAX_ATTACHMENT_BASE64) { // too large to email: send the summary sheets only
    base64 = toBase64(buildAnalyticsWorkbook(report, { businessName, periodLabel }, null));
    linesIncluded = false;
    if (base64.length > MAX_ATTACHMENT_BASE64) return reply({ error: 'The report is too large to email. Download it instead.' }, 413);
  }

  const message = reportEmail({
    businessName, periodLabel, timeZone, report, linesIncluded, lineCount: lines.length,
    currencies: currenciesBySales(report.money).map(c => {
      const m = report.money.find(row => row.currency === c)!;
      return { currency: c, gross: m.gross, net: m.net, orders: m.orders, change: percentChange(m.gross, m.previousGross) };
    }),
  });
  try {
    await sendEmail({
      to: recipients.list, replyTo: user.email || null, subject: message.subject, html: message.html, text: message.text,
      attachments: [{ name: workbookFileName(preset, now), base64, contentType: XLSX_MIME }],
    });
  } catch (error) {
    console.error('analytics email: delivery failed', error);
    return reply({ error: error instanceof EmailRejected ? 'The email was not accepted. Check the addresses and try again.' : 'The email could not be sent. Try again shortly.' }, 502);
  }
  return reply({ sent: recipients.list.length, linesIncluded });
});
