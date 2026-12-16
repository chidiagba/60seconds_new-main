const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, req = () => ({}), globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText,
    { exports, require: req, Date, Map, Set, Response, console, ...globals });
  return exports;
}
const methods = load('utils/web-payment-methods.ts');
const commerce = load('utils/commerce-rules.ts');
const storefront = load('utils/business-storefront.ts', name => name.includes('commerce-rules') ? commerce : {}, { Intl });
const key = '40000000-0000-4000-8000-000000000002';
const businessId = '10000000-0000-0000-0000-00000000000b';
const productId = '20000000-0000-0000-0000-000000000002';
const tableId = '30000000-0000-0000-0000-000000000002';

function fixture({ currency = 'EUR', tableOwner = businessId, reserveError = null, destination = null } = {}) {
  const order = { id: '50000000-0000-4000-8000-000000000002', business_id: businessId, guest_email: 'guest@example.com', currency,
    total_amount: 20.8, items: [{ name: 'Mojito', price: 10.4, quantity: 2 }] };
  const state = { rpc: [], updates: [], paystack: [], stripe: [], attempt: null };
  const checkout = { state: 'reserved', provider: 'stripe', session_id: null, expires_at: new Date(Date.now() + 1800000).toISOString() };
  const rows = {
    venue_tables: { currency, venue_id: tableOwner },
    profiles: { currency, stripe_connected_account_id: destination },
  };
  const db = {
    rpc: async (name, args) => {
      state.rpc.push({ name, args });
      if (reserveError) return { data: null, error: { message: reserveError } };
      return { data: { order, fresh: true, url: null, state: 'reserved', expiresAt: checkout.expires_at }, error: null };
    },
    from(name) {
      const chain = {
        select() { return this; }, eq() { return this; }, is() { return this; }, in() { return this; },
        update(patch) { state.updates.push({ name, patch }); if (name === 'guest_checkouts') Object.assign(checkout, patch); return this; },
        maybeSingle: async () => ({ data: name === 'web_checkout_attempts' ? state.attempt : rows[name] ?? null, error: null }),
        single: async () => ({ data: checkout, error: null }),
        then(resolve) { resolve(name === 'products' ? { data: [{ currency }], error: null } : { error: null }); },
      };
      return chain;
    },
  };
  class Stripe {
    constructor() {
      this.accounts = { retrieve: async () => ({ charges_enabled: true, payouts_enabled: true }) };
      this.checkout = { sessions: {
        create: async (params, options) => { state.stripe.push({ params, options }); return { id: 'cs_test_b', url: 'https://checkout.stripe.com/c/pay/b', expires_at: Math.floor(Date.now() / 1000) + 1860 }; },
        retrieve: async () => ({ metadata: { guest_order_id: order.id }, payment_status: 'paid' }),
      } };
    }
  }
  const mod = load('supabase/functions/_shared/web-business-checkout.ts', name =>
    name.startsWith('npm:stripe') ? Stripe
    : name.includes('stripe-connect') ? (()=>{const m={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/stripe-connect.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports:m});return m;})()
      : name.includes('web-payment-methods') ? methods
      : name.includes('commerce-rules') ? { toMinorUnits: amount => Math.round(amount * 100) }
      : name.includes('guest-paystack') ? {
        initializeGuestPaystack: async (db, o, path, channel) => { state.paystack.push({ path, channel }); return { provider: 'paystack', url: 'https://checkout.paystack.com/b' }; },
        reconcileGuestPaystack: async () => { checkout.state = 'paid'; } }
      : { fulfillGuestSession: async (session, paid) => { checkout.state = paid ? 'paid' : 'released'; return new Response('OK'); } },
    { Deno: { env: { get: name => name === 'PUBLIC_EVENT_BASE_URL' ? 'https://events.60secondsapp.io' : 'test-secret' } } });
  const menu = { action: 'checkout', businessId, kind: 'menu', email: ' guest@example.com ', items: [{ id: productId, quantity: 2 }],
    requestKey: key, buyerRegion: 'OTHER', paymentMethod: 'stripe_card' };
  const venue = { action: 'checkout', businessId, kind: 'venue', email: 'guest@example.com', requestKey: key, buyerRegion: 'NG', paymentMethod: 'paystack_transfer',
    booking: { tableId, startsAt: '2026-12-12T20:00:00Z', partySize: 4, name: ' Ada ', note: '' } };
  return { ...mod, db, state, checkout, order, menu, venue };
}

test('menu purchase reserves through the database and returns to the business page after Stripe', async () => {
  const x = fixture();
  const result = await x.createBusinessCheckout(x.db, x.menu);
  assert.equal(result.status, 200);
  assert.equal(result.body.url, 'https://checkout.stripe.com/c/pay/b');
  const reserve = x.state.rpc[0];
  assert.equal(reserve.name, 'reserve_business_web_checkout');
  assert.equal(reserve.args.checkout_kind, 'menu');
  assert.equal(reserve.args.buyer_email, 'guest@example.com');
  assert.equal(reserve.args.booking, null);
  const session = x.state.stripe[0];
  assert.match(session.params.success_url, new RegExp(`/b/${businessId}\\?attempt=${key}&payment=processing$`));
  assert.equal(session.params.metadata.guest_order_id, x.order.id);
  assert.equal(session.options.idempotencyKey, `web-business-${x.order.id}`);
});

test('guest table booking in NGN uses the chosen Paystack channel and a clean booking', async () => {
  const x = fixture({ currency: 'NGN' });
  const result = await x.createBusinessCheckout(x.db, x.venue);
  assert.equal(result.status, 200);
  assert.equal(x.state.paystack[0].channel, 'bank_transfer');
  assert.equal(x.state.rpc[0].args.booking.name, 'Ada');
  assert.equal(x.state.rpc[0].args.booking.note, null);
  assert.equal(x.state.rpc[0].args.booking.startsAt, '2026-12-12T20:00:00.000Z');
});

test('invalid requests are rejected before anything is reserved', async () => {
  const cases = [
    ['another business table', fixture({ tableOwner: '10000000-0000-0000-0000-00000000000c' }), x => x.venue],
    ['empty basket', fixture(), x => ({ ...x.menu, items: [] })],
    ['bad email', fixture(), x => ({ ...x.menu, email: 'nope' })],
    ['Paystack for EUR', fixture(), x => ({ ...x.menu, buyerRegion: 'NG', paymentMethod: 'paystack_card' })],
    ['unsupported currency', fixture({ currency: 'KWD' }), x => x.menu],
    ['missing arrival', fixture(), x => ({ ...x.venue, booking: { ...x.venue.booking, startsAt: 'soon' } })],
  ];
  for (const [label, x, input] of cases) {
    const result = await x.createBusinessCheckout(x.db, input(x));
    assert.equal(result.status, 400, label);
    assert.equal(result.body.reserved, false, label);
    assert.equal(x.state.rpc.length, 0, label);
  }
});

test('sold-out and double-booking messages reach the guest; unexpected errors stay generic', async () => {
  let x = fixture({ currency: 'NGN', reserveError: 'This table was just booked for that time. Choose another time.' });
  assert.match((await x.createBusinessCheckout(x.db, x.venue)).body.error, /just booked/);
  x = fixture({ reserveError: 'duplicate key value violates unique constraint "orders_pkey"' });
  assert.match((await x.createBusinessCheckout(x.db, x.menu)).body.error, /could not be reserved/);
});

test('status only answers for this business and settles a paid Stripe session', async () => {
  const x = fixture();
  x.state.attempt = { order_id: x.order.id, business_id: businessId, kind: 'menu', checkout_url: 'https://checkout.stripe.com/c/pay/b' };
  x.checkout.session_id = 'cs_test_b';
  const result = await x.businessCheckoutStatus(x.db, businessId, key);
  assert.equal(result.status, 200);
  assert.equal(result.body.state, 'paid');
  assert.equal(result.body.url, null);
  assert.equal((await x.businessCheckoutStatus(x.db, '10000000-0000-0000-0000-00000000000c', key)).status, 404);
  x.state.attempt = { ...x.state.attempt, kind: 'event' };
  assert.equal((await x.businessCheckoutStatus(x.db, businessId, key)).status, 404);
});

test('QR link, basket totals and fees match what the server charges', () => {
  assert.equal(storefront.storefrontUrl(businessId, 'https://events.60secondsapp.io/'), `https://events.60secondsapp.io/b/${businessId}`);
  const menu = [{ id: 'a', price: 10, currency: 'EUR' }, { id: 'b', price: 3.33, currency: 'EUR' }];
  const basket = storefront.basketLines(menu, { a: 2, b: 1, missing: 4 });
  assert.equal(basket.length, 2);
  // 10 x 1.04 = 10.40 twice, 3.33 x 1.04 = 3.46 (rounded per item as in reserve_menu_order).
  assert.equal(storefront.basketTotal(basket, 'EUR'), 24.26);
  assert.equal(storefront.basketTotal([{ id: 'c', price: 1000, quantity: 1 }], 'JPY'), 1040);
  assert.equal(storefront.basketCurrency([{ currency: 'eur' }, { currency: 'EUR' }]), 'EUR');
  assert.equal(storefront.basketCurrency([{ currency: 'EUR' }, { currency: 'USD' }]), null);
});

 test('connected storefront sellers record their destination before settlement', async () => {
  const x = fixture({ destination: 'acct_seller' });
  const result = await x.createBusinessCheckout(x.db, x.menu);
  assert.equal(result.status, 200);
  assert.equal(x.state.updates.find(x => 'stripe_destination' in x.patch).patch.stripe_destination, 'acct_seller');
  assert.equal(x.state.stripe[0].params.payment_intent_data.transfer_data.destination, 'acct_seller');
 });
