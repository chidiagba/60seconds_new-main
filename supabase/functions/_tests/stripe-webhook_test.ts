import Stripe from 'npm:stripe@23.2.0';
import { verifyStripeEvent } from '../_shared/stripe-webhook.ts';

const stripe = new Stripe('sk_test_webhook_regression');
const payload = JSON.stringify({ id: 'evt_test', object: 'event', type: 'account.updated', data: { object: { id: 'acct_test' } } });

Deno.test('platform and Connect signatures both verify independently', async () => {
  for (const secret of ['whsec_platform', 'whsec_connect']) {
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret });
    const event = await verifyStripeEvent(stripe, payload, signature, ['whsec_platform', 'whsec_connect']);
    if (event.id !== 'evt_test') throw new Error('Wrong event');
  }
});

Deno.test('unknown signatures, modified bodies, and missing secrets are rejected', async () => {
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: 'whsec_connect' });
  for (const [body, secrets] of [[payload, ['whsec_other']], [payload + ' ', ['whsec_connect']], [payload, [undefined]]] as Array<[string, Array<string | undefined>]>) {
    let rejected = false;
    try { await verifyStripeEvent(stripe, body, signature, secrets); } catch { rejected = true; }
    if (!rejected) throw new Error('Untrusted webhook accepted');
  }
});
