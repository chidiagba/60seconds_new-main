const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
const mod = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('utils/stripe-payouts.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: mod });
const { stripeSetupView } = mod;

test('each Stripe state tells the business what to do next', () => {
  assert.equal(stripeSetupView(null).button.action, 'start');
  assert.equal(stripeSetupView('in_progress').button.label, 'Continue Stripe setup');
  assert.equal(stripeSetupView('action_required', 'Stripe needs an identity document before payouts can start.').body, 'Stripe needs an identity document before payouts can start.');
  assert.equal(stripeSetupView('in_review').button.action, 'dashboard');
  assert.equal(stripeSetupView('verified').tone, 'good');
  assert.equal(stripeSetupView('rejected').tone, 'bad');
});

test('Stripe bank details are collected by Stripe, not typed into the app', () => {
  const screen = fs.readFileSync('app/bank-accounts.tsx', 'utf8');
  assert.match(screen, /usesStripe \? \(/);
  assert.match(screen, /<StripePayoutSetup countryCode=\{countryCode\}/);
  const fn = fs.readFileSync('supabase/functions/stripe-connect-onboarding/index.ts', 'utf8');
  assert.match(fn, /type: 'account_onboarding'/);
  assert.doesNotMatch(fn, /business_type: 'company'/);
  assert.match(fn, /service_agreement: 'recipient'/);
  const legacy = fs.readFileSync('supabase/functions/stripe-verify-business-bank-account/index.ts', 'utf8');
  assert.match(legacy, /Stripe now verifies bank accounts in its own secure form/);
});

test('checkouts never send money to a Stripe account that is not ready', () => {
  for (const file of ['supabase/functions/guest-event/index.ts', 'supabase/functions/_shared/web-event-checkout.ts', 'supabase/functions/_shared/web-business-checkout.ts', 'supabase/functions/stripe-create-checkout/index.ts']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.match(src, /saleDestination\(stripe/, file);
    assert.doesNotMatch(src, /not enabled (web )?payments yet|Seller payments are not available yet/, file);
  }
  assert.match(fs.readFileSync('supabase/functions/guest-checkout-webhook/index.ts', 'utf8'), /account\.updated/);
});
