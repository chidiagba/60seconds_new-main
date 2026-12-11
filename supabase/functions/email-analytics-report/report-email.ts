// Recipient checks and the email text for the analytics report. No Deno APIs, so it can be unit-tested.
import type { AnalyticsReport } from '../../../utils/business-analytics.ts';

export const MAX_RECIPIENTS = 5;
/** Postmark accepts 10 MB per message; base64 adds a third, so keep the file well under that. */
export const MAX_ATTACHMENT_BASE64 = 7_000_000;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

export function parseRecipients(value: unknown): { ok: true; list: string[] } | { ok: false; error: string } {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;\s]+/) : [];
  const list = [...new Set(raw.filter(v => typeof v === 'string').map(v => v.trim().toLowerCase()).filter(Boolean))];
  if (!list.length) return { ok: false, error: 'Add at least one email address.' };
  if (list.length > MAX_RECIPIENTS) return { ok: false, error: `Send to at most ${MAX_RECIPIENTS} addresses at a time.` };
  const bad = list.find(v => v.length > 254 || !EMAIL.test(v));
  if (bad) return { ok: false, error: `“${bad.slice(0, 60)}” is not a valid email address.` };
  return { ok: true, list };
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const amount = (v: number | null, currency: string) => {
  if (v === null || v === undefined) return '—';
  try { return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 2 }).format(v); } catch { return `${currency} ${v.toFixed(2)}`; }
};
const changeText = (c: number | null) => (c === null ? 'no earlier sales to compare' : `${c > 0 ? '+' : ''}${c}% on the previous period`);

export function reportEmail(input: {
  businessName: string | null; periodLabel: string; timeZone: string; report: AnalyticsReport; linesIncluded: boolean; lineCount: number;
  currencies: { currency: string; gross: number; net: number | null; orders: number; change: number | null }[];
}): { subject: string; html: string; text: string } {
  const who = input.businessName || 'Your business';
  const range = `${input.report.period.start.slice(0, 10)} to ${input.report.period.end.slice(0, 10)}`;
  const subject = `${who}: sales report, ${input.periodLabel.toLowerCase()}`;
  const rows = input.currencies.map(c => ({
    sales: amount(c.gross, c.currency), net: amount(c.net, c.currency), orders: c.orders, change: changeText(c.change), currency: c.currency,
  }));
  const linesNote = input.linesIncluded
    ? `The “Sales lines” sheet lists all ${input.lineCount} items sold.`
    : 'The list of every item sold was too large to email; download it from Analytics in the app.';
  const textRows = rows.length
    ? rows.map(r => `${r.currency}: sales ${r.sales}, your earnings ${r.net}, ${r.orders} orders (${r.change})`).join('\n')
    : 'No paid sales in this period.';
  const text = `${who} — sales report\n${input.periodLabel}: ${range} (${input.timeZone})\n\n${textRows}\n\nThe full report is attached as an Excel file. ${linesNote}\n\nSent from Analytics in the 60seconds app. Reply to this email to reach the account that sent it.`;
  const table = rows.length
    ? `<table cellpadding="8" style="border-collapse:collapse;font-size:14px"><tr style="background:#f0f0f5;text-align:left"><th>Currency</th><th>Sales</th><th>Your earnings</th><th>Orders</th><th>Change</th></tr>${
      rows.map(r => `<tr style="border-top:1px solid #ddd"><td>${esc(r.currency)}</td><td>${esc(r.sales)}</td><td>${esc(r.net)}</td><td>${r.orders}</td><td>${esc(r.change)}</td></tr>`).join('')}</table>`
    : '<p>No paid sales in this period.</p>';
  const html = `<div style="font-family:Arial,sans-serif;color:#222;max-width:640px"><h2 style="margin-bottom:4px">${esc(who)} — sales report</h2><p style="color:#666;margin-top:0">${esc(input.periodLabel)}: ${esc(range)} (${esc(input.timeZone)})</p>${table}<p>The full report is attached as an Excel file, with sheets for products, customers, busiest times, events, attendance and views. ${esc(linesNote)}</p><p style="color:#888;font-size:12px">Sent from Analytics in the 60seconds app. Reply to this email to reach the account that sent it.</p></div>`;
  return { subject, html, text };
}
