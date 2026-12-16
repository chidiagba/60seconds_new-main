// Guest checkout from a business's QR page, for its permanent menu and venue tables.
// Mirrors web-event-checkout.ts: the database reserves stock or the table under a
// retry-safe request key, then a Stripe or Paystack page collects the payment. Paid
// orders settle through the same webhook, receipts and emails as event purchases.
import Stripe from 'npm:stripe@23.2.0';
import { webPaymentRoute, validWebAttempt, webCheckoutItems } from '../../../utils/web-payment-methods.ts';
import { toMinorUnits } from '../../../utils/commerce-rules.ts';
import { initializeGuestPaystack, reconcileGuestPaystack } from './guest-paystack.ts';
import { fulfillGuestSession } from './guest-fulfillment.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNSUPPORTED = ['BHD', 'JOD', 'KWD', 'OMR', 'TND', 'ISK'];
const publicBase = () => (Deno.env.get('PUBLIC_EVENT_BASE_URL') || 'https://events.60secondsapp.io').replace(/\/$/, '');
const safeUrl = (url: unknown) => typeof url === 'string' && /^https:\/\/checkout\.(stripe|paystack)\.com\//.test(url);
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => ({ status, body: { error, ...extra } });

type Booking = { tableId: string; startsAt: string; partySize: number; name: string; note: string | null };
type Bill = { tabId: string; token: string; tip: number };

/** Validates the browser's request before anything is reserved. */
export function parseBusinessCheckout(input: any) {
  if (!UUID.test(input?.businessId || '')) throw new Error('Business unavailable.');
  if (input.kind !== 'menu' && input.kind !== 'venue' && input.kind !== 'tab') throw new Error('Choose what to buy.');
  if (!validWebAttempt(input.requestKey)) throw new Error('Invalid checkout attempt.');
  if (typeof input.email !== 'string' || input.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    throw new Error('Enter a valid email address.');
  }
  if (input.kind === 'menu') {
    const items = webCheckoutItems(input.items || [], 30);
    if (!items.length) throw new Error('Add something from the menu first.');
    return { businessId: input.businessId.toLowerCase(), kind: 'menu' as const, email: input.email.trim(), items, booking: null as Booking | Bill | null };
  }
  if (input.kind === 'tab') {
    const bill = input.bill || {};
    if (!UUID.test(bill.tabId || '')) throw new Error('This bill is unavailable.');
    if (typeof bill.token !== 'string' || !/^[0-9a-f]{64}$/.test(bill.token)) throw new Error('Scan the table QR again to pay.');
    const tip = Number(bill.tip ?? 0);
    if (!Number.isFinite(tip) || tip < 0 || tip > 100_000_000) throw new Error('Enter a valid tip.');
    return { businessId: input.businessId.toLowerCase(), kind: 'tab' as const, email: input.email.trim(), items: [],
      booking: { tabId: bill.tabId.toLowerCase(), token: bill.token, tip } as Booking | Bill | null, tableId: UUID.test(bill.tableId || '') ? bill.tableId.toLowerCase() : null };
  }
  const b = input.booking || {};
  if (!UUID.test(b.tableId || '')) throw new Error('Choose a table.');
  if (typeof b.startsAt !== 'string' || !Number.isFinite(Date.parse(b.startsAt))) throw new Error('Choose a date and arrival time.');
  if (!Number.isInteger(b.partySize) || b.partySize < 1 || b.partySize > 100) throw new Error('Choose the number of guests.');
  if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 120) throw new Error('Enter the name for the booking.');
  if (b.note != null && (typeof b.note !== 'string' || b.note.length > 500)) throw new Error('The note is too long.');
  const booking: Booking = {
    tableId: b.tableId.toLowerCase(), startsAt: new Date(b.startsAt).toISOString(), partySize: b.partySize,
    name: b.name.trim(), note: typeof b.note === 'string' && b.note.trim() ? b.note.trim() : null,
  };
  return { businessId: input.businessId.toLowerCase(), kind: 'venue' as const, email: input.email.trim(), items: [], booking: booking as Booking | Bill | null };
}

/** The currency the order will use, so the payment method can be checked before reserving. */
async function expectedCurrency(db: any, request: ReturnType<typeof parseBusinessCheckout>): Promise<string> {
  if (request.kind === 'tab') {
    const { data, error } = await db.from('dine_tabs').select('currency,business_id').eq('id', (request.booking as Bill).tabId).maybeSingle();
    if (error) throw error;
    if (!data || data.business_id !== request.businessId) throw new Error('This bill is unavailable.');
    return String(data.currency).toUpperCase();
  }
  if (request.kind === 'venue') {
    const { data, error } = await db.from('venue_tables').select('currency,venue_id').eq('id', (request.booking as Booking).tableId).eq('is_active', true).maybeSingle();
    if (error) throw error;
    if (!data || data.venue_id !== request.businessId) throw new Error('This table is unavailable.');
    return String(data.currency).toUpperCase();
  }
  const [{ data: products, error }, { data: profile }] = await Promise.all([
    db.from('products').select('currency').eq('business_id', request.businessId).is('event_id', null).in('id', request.items.map(i => i.id)),
    db.from('profiles').select('currency').eq('id', request.businessId).maybeSingle(),
  ]);
  if (error) throw error;
  const fallback = String(profile?.currency || 'USD').trim().toUpperCase();
  const currencies = new Set<string>((products || []).map((p: any) => String(p.currency || fallback).trim().toUpperCase() || fallback));
  if (currencies.size > 1) throw new Error('Items in different currencies must be bought separately.');
  return [...currencies][0] || fallback;
}

export async function createBusinessCheckout(db: any, input: any) {
  let request: ReturnType<typeof parseBusinessCheckout>; let route: ReturnType<typeof webPaymentRoute>;
  try {
    request = parseBusinessCheckout(input);
    const currency = await expectedCurrency(db, request);
    if (UNSUPPORTED.includes(currency)) throw new Error('Checkout is unavailable for this currency.');
    route = webPaymentRoute(input.buyerRegion, currency, input.paymentMethod);
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : 'Invalid checkout request', { reserved: false });
  }
  if (!Deno.env.get(route.provider === 'paystack' ? 'PAYSTACK_SECRET_KEY' : 'STRIPE_SECRET_KEY')) {
    return fail(409, 'The selected payment provider is unavailable.', { reserved: false });
  }

  const { data: attempt, error: reserveError } = await db.rpc('reserve_business_web_checkout', {
    business_key: request.businessId, checkout_kind: request.kind, buyer_email: request.email,
    requested_items: request.items, booking: request.booking, attempt_key: input.requestKey,
    region: input.buyerRegion, method: route.id,
  });
  if (reserveError || !attempt?.order) {
    const message = String(reserveError?.message || '');
    // Reservation errors raised on purpose are safe and useful to show.
    const known = /(unavailable|insufficient stock|just booked|booking dates|guest count|valid email|name|currencies|different details|tab|bill|tip|payment for this bill|nothing to pay|scan the table)/i.test(message);
    const existing = await db.from('web_checkout_attempts').select('order_id').eq('request_key', input.requestKey).maybeSingle();
    return fail(409, known ? message : 'Checkout could not be reserved. Check your basket and try again.',
      !existing.error && !existing.data ? { reserved: false } : {});
  }
  if (attempt.state === 'paid') return { status: 200, body: { completed: true, requestKey: input.requestKey } };
  if (attempt.state !== 'reserved' || Date.parse(attempt.expiresAt) <= Date.now()) {
    return fail(409, 'This checkout has expired. Check payment status before starting another purchase.');
  }
  if (safeUrl(attempt.url)) return { status: 200, body: { url: attempt.url, provider: route.provider, requestKey: input.requestKey } };
  if (!attempt.fresh) return fail(409, 'This payment is being prepared or awaiting confirmation. Check payment status before trying again.');

  const order = attempt.order;
  // Fail closed if the database quote differs from the allowed payment currency.
  webPaymentRoute(input.buyerRegion, order.currency, route.id);
  // A bill returns to its table page; other purchases to the business page.
  const tableId = request.kind === 'tab' ? (request as { tableId?: string | null }).tableId : null;
  const returnPath = tableId
    ? `/t/${tableId}?attempt=${encodeURIComponent(input.requestKey)}`
    : `/b/${request.businessId}?attempt=${encodeURIComponent(input.requestKey)}`;
  let result: { url: string; provider: string };
  if (route.provider === 'paystack') {
    result = await initializeGuestPaystack(db, order, returnPath, route.channel);
  } else {
    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, { maxNetworkRetries: 2 });
    const { data: owner, error: ownerError } = await db.from('profiles').select('stripe_connected_account_id').eq('id', order.business_id).maybeSingle();
    if (ownerError) throw ownerError;
    // Same rule as event web checkout: connected sellers receive a destination charge.
    let destination: string | undefined;
    if (owner?.stripe_connected_account_id) {
      const account = await stripe.accounts.retrieve(owner.stripe_connected_account_id);
      if (!account.charges_enabled || !account.payouts_enabled) throw new Error('Seller payments are not available yet.');
      destination = owner.stripe_connected_account_id;
    }
    const { error: settlementError } = await db.from('guest_checkouts').update({ stripe_destination: destination || null }).eq('order_id', order.id);
    if (settlementError) throw settlementError;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment', allowed_payment_method_types: ['card'], customer_email: order.guest_email,
      client_reference_id: order.id, metadata: { guest_order_id: order.id },
      expires_at: Math.floor(Date.now() / 1000) + 1860,
      line_items: order.items.map((item: any) => ({ quantity: item.quantity, price_data: {
        currency: order.currency.toLowerCase(), unit_amount: toMinorUnits(item.price, order.currency), product_data: { name: item.name },
      } })),
      ...(destination ? { payment_intent_data: {
        application_fee_amount: toMinorUnits(order.total_amount - order.total_amount / 1.04, order.currency),
        transfer_data: { destination },
      } } : {}),
      success_url: `${publicBase()}${returnPath}&payment=processing`,
      cancel_url: `${publicBase()}${returnPath}&cancelled=1`,
    }, { idempotencyKey: `web-business-${order.id}` });
    if (!safeUrl(session.url)) throw new Error('Invalid checkout URL');
    const { error } = await db.from('guest_checkouts').update({ provider: 'stripe', session_id: session.id, expires_at: new Date(session.expires_at * 1000).toISOString() }).eq('order_id', order.id);
    if (error) throw error;
    result = { url: session.url!, provider: 'stripe' };
  }
  const { error } = await db.from('web_checkout_attempts').update({ checkout_url: result.url }).eq('request_key', input.requestKey);
  if (error) throw error;
  return { status: 200, body: { ...result, requestKey: input.requestKey } };
}

/** Browser query parameters are never treated as proof of a successful payment. */
export async function businessCheckoutStatus(db: any, businessId: unknown, key: unknown) {
  if (!validWebAttempt(key) || typeof businessId !== 'string' || !UUID.test(businessId)) return fail(400, 'Invalid checkout attempt.');
  const { data: attempt, error } = await db.from('web_checkout_attempts').select('order_id,business_id,kind,checkout_url').eq('request_key', key).maybeSingle();
  if (error) throw error;
  if (!attempt || attempt.kind === 'event' || attempt.business_id !== businessId.toLowerCase()) {
    return fail(404, 'Checkout not found. Retry with the same checkout details.');
  }
  const read = () => db.from('guest_checkouts').select('state,provider,session_id,expires_at,email_sent_at,tracking_code').eq('order_id', attempt.order_id).single();
  let { data: checkout, error: readError } = await read();
  if (readError || !checkout) throw readError || new Error('Checkout unavailable');
  if (checkout.state === 'reserved' && checkout.session_id) {
    try {
      if (checkout.provider === 'paystack') await reconcileGuestPaystack(db, checkout.session_id);
      else {
        const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, { maxNetworkRetries: 2 });
        const session = await stripe.checkout.sessions.retrieve(checkout.session_id);
        if (session.metadata?.guest_order_id !== attempt.order_id) throw new Error('Checkout mismatch');
        if (session.payment_status === 'paid' || session.status === 'expired') await fulfillGuestSession(session, session.payment_status === 'paid');
      }
    } catch { /* Keep the durable state; server reconciliation retries. */ }
    const refreshed = await read();
    if (refreshed.error || !refreshed.data) throw refreshed.error || new Error('Checkout unavailable');
    checkout = refreshed.data;
  }
  return { status: 200, body: {
    kind: attempt.kind, state: checkout.state, provider: checkout.provider, expiresAt: checkout.expires_at,
    emailSent: !!checkout.email_sent_at, trackingCode: checkout.tracking_code,
    url: checkout.state === 'reserved' && Date.parse(checkout.expires_at) > Date.now() && safeUrl(attempt.checkout_url) ? attempt.checkout_url : null,
  } };
}
