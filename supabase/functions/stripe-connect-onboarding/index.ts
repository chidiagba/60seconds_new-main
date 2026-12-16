// Links a business's bank account for Stripe payouts through Stripe's own onboarding form,
// which verifies the business and its bank (the Stripe counterpart of Paystack's account check).
//
// POST { action: 'start', countryCode } → { url } to open Stripe's form (creates the account if needed)
// POST { action: 'status' }             → current status; also saves it to business_bank_accounts
// POST { action: 'dashboard' }          → { url } to the Stripe Express dashboard (change bank later)
import Stripe from 'npm:stripe@23.2.0';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsForRequest } from '../_shared/cors.ts';
import { connectStatus, saveConnectStatus } from '../_shared/stripe-connect.ts';

const publicBase = () => (Deno.env.get('PUBLIC_EVENT_BASE_URL') || 'https://events.60secondsapp.io').replace(/\/$/, '');

Deno.serve(async (req) => {
  const cors = corsForRequest(req);
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) return reply({ error: 'Stripe is not configured on the server.' }, 503);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return reply({ error: 'Sign in again to manage payouts.' }, 401);
  const { data: profile } = await admin.from('profiles').select('user_type,business_name,full_name,email,country_code').eq('id', user.id).maybeSingle();
  if (profile?.user_type !== 'business') return reply({ error: 'Payouts are for business accounts.' }, 403);

  let input: { action?: string; countryCode?: string };
  try { input = await req.json(); } catch { return reply({ error: 'Invalid request' }, 400); }
  const stripe = new Stripe(key, { maxNetworkRetries: 2 });
  const { data: saved } = await admin.from('business_bank_accounts').select('stripe_connected_account_id,payout_provider').eq('user_id', user.id).maybeSingle();
  const existingId = String(user.app_metadata?.stripe_connected_account_id || saved?.stripe_connected_account_id || '').trim() || null;
  const name = String(profile?.business_name || profile?.full_name || '').trim();

  const save = (account: any) => saveConnectStatus(admin, user.id, account, name);

  try {
    if (input.action === 'status') {
      if (!existingId) return reply(connectStatus(null));
      return reply(await save(await stripe.accounts.retrieve(existingId)));
    }

    if (input.action === 'dashboard') {
      if (!existingId) return reply({ error: 'Set up Stripe payouts first.' }, 409);
      const link = await stripe.accounts.createLoginLink(existingId);
      return reply({ url: link.url });
    }

    if (input.action === 'start') {
      const country = String(input.countryCode || profile?.country_code || '').trim().toUpperCase();
      if (country === 'NG') return reply({ error: 'Nigerian bank accounts are paid out through Paystack. Choose Paystack instead.' }, 422);
      let accountId = existingId;
      if (!accountId) {
        if (!/^[A-Z]{2}$/.test(country)) return reply({ error: 'Choose the country of your bank account first.' }, 422);
        const common = {
          type: 'express' as const, country, email: user.email || profile?.email || undefined,
          // 60seconds sends money when a business withdraws, so Stripe does not pay out on its own schedule.
          settings: { payouts: { schedule: { interval: 'manual' as const } } },
          business_profile: { name: name || undefined, product_description: 'Events, tickets, tables and drinks sold on 60seconds' },
          metadata: { user_id: user.id, source: 'stripe_connect_onboarding' },
        };
        let account;
        try {
          account = await stripe.accounts.create({ ...common, capabilities: { card_payments: { requested: true }, transfers: { requested: true } } },
            { idempotencyKey: `connect-account-${user.id}-full` });
        } catch (error) {
          // Countries where Stripe only offers payouts to a platform's sellers (for example Ghana or Kenya
          // for a US platform) take a recipient account: it can receive money but not take card payments itself.
          if (!/card_payments|service agreement|not supported|cross.border/i.test(error instanceof Error ? error.message : '')) throw error;
          account = await stripe.accounts.create({ ...common, capabilities: { transfers: { requested: true } }, tos_acceptance: { service_agreement: 'recipient' } },
            { idempotencyKey: `connect-account-${user.id}-recipient` });
        }
        accountId = account.id;
        const { error } = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...user.app_metadata, stripe_connected_account_id: accountId } });
        if (error) throw new Error('Could not save the Stripe account');
      } else {
        // Accounts made by the old flow: make withdrawals possible by keeping payouts manual.
        const account = await stripe.accounts.retrieve(accountId);
        if (account.settings?.payouts?.schedule?.interval !== 'manual') {
          await stripe.accounts.update(accountId, { settings: { payouts: { schedule: { interval: 'manual' } } } }).catch(() => undefined);
        }
      }
      await save(await stripe.accounts.retrieve(accountId));
      const link = await stripe.accountLinks.create({
        account: accountId, type: 'account_onboarding',
        refresh_url: `${publicBase()}/stripe-onboarding?result=refresh`,
        return_url: `${publicBase()}/stripe-onboarding?result=return`,
      });
      return reply({ url: link.url });
    }
    return reply({ error: 'Unknown action' }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Stripe request failed';
    // Stripe explains country and platform problems in plain words; pass those on.
    const known = /country|not supported|platform|capabilit|account|requirement/i.test(message);
    console.error('stripe-connect-onboarding', message);
    return reply({ error: known ? `Stripe: ${message}` : 'Stripe could not be reached. Please try again.' }, 422);
  }
});
