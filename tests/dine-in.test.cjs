const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
const load = (file, mods = {}) => {
  const exports = {};
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(out, { exports, require: n => mods[n] ?? (() => { throw new Error('unexpected ' + n); })(), Math, Map });
  return exports;
};
const rules = load('utils/commerce-rules.ts');
const money = load('features/dine/money.ts', { '@/utils/commerce-rules': rules });
const json = v => JSON.parse(JSON.stringify(v));

test('tips are a share of the bill in the currency\'s smallest unit', () => {
  assert.equal(money.tipFor(18200, 10, 'NGN'), 1820);
  assert.equal(money.tipFor(47.3, 15, 'CHF'), 7.1);
  assert.equal(money.tipFor(12345, 5, 'XOF'), 617);
  assert.equal(money.tipFor(100, 0, 'EUR'), 0);
});

test('the tab lists newest rounds first and hides removed items for guests', () => {
  const items = [{ round: 1, status: 'served', n: 'a' }, { round: 2, status: 'void', n: 'b' }, { round: 2, status: 'ordered', n: 'c' }, { round: 1, status: 'ready', n: 'd' }];
  assert.deepEqual(json(money.rounds(items)).map(r => [r.round, r.items.map(i => i.n).join('')]), [[2, 'c'], [1, 'ad']]);
  assert.equal(json(money.rounds(items, true))[0].items.length, 2);
});

test('the table QR and kitchen links have the expected shape', () => {
  const src = fs.readFileSync('features/dine/api.ts', 'utf8');
  const fns = src.slice(src.indexOf('export const tableUrl'));
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fns, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports });
  assert.equal(exports.tableUrl('https://events.60secondsapp.io/', 'abc'), 'https://events.60secondsapp.io/t/abc');
  assert.equal(exports.kitchenUrl('https://events.60secondsapp.io', 'f'.repeat(64)), `https://events.60secondsapp.io/kitchen#${'f'.repeat(64)}`);
});

test('a tap on a dine-in push opens the orders screen', () => {
  const src = fs.readFileSync('components/chat/MessageNotificationBridge.tsx', 'utf8');
  assert.match(src, /data\.kind === 'dine'\) \{\s*router\.push\('\/business\/dine'\)/);
});

test('a paid bill gets an itemised receipt, escaped, with no QR codes', () => {
  const src = fs.readFileSync('supabase/functions/_shared/guest-fulfillment.ts', 'utf8');
  const escapeLine = src.match(/const escape = [^\n]+/)[0];
  const fn = src.slice(src.indexOf('export function billEmail'), src.indexOf('async function sendBillEmail'));
  const exports = {};
  vm.runInNewContext(ts.transpileModule(`${escapeLine}\n${fn}`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { exports, currencyDigits: rules.currencyDigits });
  const mail = exports.billEmail({ order_number: 'R-12', currency: 'NGN', total_amount: 19700, notes: 'Dine-in bill · Table 5',
    items: [{ type: 'tab_item', name: 'Suya <b>platter</b>', quantity: 2, price: 5200 }, { type: 'tab_item', name: 'Chapman', quantity: 3, price: 2600 }, { type: 'tip', name: 'Tip', quantity: 1, price: 1500 }] });
  assert.equal(mail.subject, 'Your receipt R-12');
  assert.match(mail.html, /2 × Suya &lt;b&gt;platter&lt;\/b&gt;/);
  assert.match(mail.html, /10400.00 NGN/);
  assert.match(mail.html, /Total paid<\/strong><\/td><td style="text-align:right"><strong>19700.00 NGN/);
  assert.doesNotMatch(mail.html, /cid:qr/);
  assert.match(mail.text, /1 x Tip: 1500.00 NGN/);
});

test('the checkout server accepts a bill only with a well-formed tab, token and tip', () => {
  const src = fs.readFileSync('supabase/functions/_shared/web-business-checkout.ts', 'utf8');
  const fn = src.slice(src.indexOf('export function parseBusinessCheckout'), src.indexOf('/** The currency the order will use'));
  const exports = {};
  const helpers = 'const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; type Booking = any; type Bill = any;';
  vm.runInNewContext(ts.transpileModule(`${helpers}\n${fn}`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { exports, validWebAttempt: k => /^[0-9a-f-]{36}$/.test(k), webCheckoutItems: () => [] });
  const base = { businessId: '11111111-1111-4111-8111-111111111111', kind: 'tab', email: 'a@b.co', requestKey: '22222222-2222-4222-8222-222222222222' };
  const bill = { tabId: '33333333-3333-4333-8333-333333333333', token: 'a'.repeat(64), tip: 1500, tableId: '44444444-4444-4444-8444-444444444444' };
  const parsed = exports.parseBusinessCheckout({ ...base, bill });
  assert.equal(parsed.kind, 'tab');
  assert.equal(parsed.tableId, bill.tableId);
  assert.equal(JSON.stringify(parsed.booking), JSON.stringify({ tabId: bill.tabId, token: bill.token, tip: 1500 }));
  assert.throws(() => exports.parseBusinessCheckout({ ...base, bill: { ...bill, token: 'short' } }), /Scan the table QR/);
  assert.throws(() => exports.parseBusinessCheckout({ ...base, bill: { ...bill, tip: -5 } }), /valid tip/);
  assert.throws(() => exports.parseBusinessCheckout({ ...base, bill: { ...bill, tabId: 'x' } }), /unavailable/);
});
