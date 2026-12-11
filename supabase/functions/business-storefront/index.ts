// Guest checkout for a business's QR page (permanent menu and venue tables).
// Event tickets and products on the same page use the existing guest-event function.
//   { action: 'checkout', businessId, kind: 'menu' | 'venue', email, items?, booking?,
//     requestKey, buyerRegion, paymentMethod }
//   { action: 'checkout-status', businessId, requestKey }
import { corsForRequest } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/service-client.ts';
import { allowRequest } from '../_shared/rate-limit.ts';
import { businessCheckoutStatus, createBusinessCheckout } from '../_shared/web-business-checkout.ts';

Deno.serve(async req => {
  const headers = { ...corsForRequest(req), 'Cache-Control': 'no-store' };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const db = createServiceClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  try {
    const input = await req.json().catch(() => ({}));
    if (input.action === 'checkout-status') {
      const result = await businessCheckoutStatus(db, input.businessId, input.requestKey);
      return reply(result.body, result.status);
    }
    if (input.action === 'checkout') {
      const identity = typeof input.email === 'string' ? input.email.trim().toLowerCase() : 'unknown';
      if (!await allowRequest(db, req, 'business-checkout', identity, 15)) return reply({ error: 'Too many attempts. Try again later.' }, 429);
      const result = await createBusinessCheckout(db, input);
      return reply(result.body, result.status);
    }
    return reply({ error: 'Unknown action' }, 400);
  } catch (error) {
    console.error('Business checkout failed', error);
    return reply({ error: 'Unable to complete checkout. Please try again.' }, 500);
  }
});
