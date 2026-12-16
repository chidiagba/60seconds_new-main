import type Stripe from 'npm:stripe@23.2.0';

// Platform checkout and connected-account destinations have separate signing secrets.
export async function verifyStripeEvent(stripe: Stripe, payload: string, signature: string, secrets: Array<string | undefined>): Promise<Stripe.Event> {
  for (const secret of secrets.filter((value): value is string => !!value)) {
    try { return await stripe.webhooks.constructEventAsync(payload, signature, secret); }
    catch { /* Try the other configured destination before rejecting the delivery. */ }
  }
  throw new Error('Invalid Stripe webhook signature');
}
