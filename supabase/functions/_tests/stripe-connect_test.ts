import { bankAccountRow, canReceiveSales, connectStatus, describeRequirements, saleDestination, saveConnectStatus } from '../_shared/stripe-connect.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const bank = { object: 'bank_account', id: 'ba_1', bank_name: 'Barclays', last4: '6789', currency: 'gbp', country: 'GB', account_holder_name: 'Club Ltd', default_for_currency: true };
const account = (over: Record<string, unknown> = {}) => ({
  id: 'acct_1', country: 'GB', details_submitted: true, charges_enabled: true, payouts_enabled: true,
  capabilities: { transfers: 'active', card_payments: 'active' }, requirements: { currently_due: [], past_due: [] },
  external_accounts: { data: [bank] }, ...over,
});

Deno.test('Stripe states follow what the account still needs', () => {
  assert(connectStatus(null).state === 'not_started', 'no account');
  assert(connectStatus(account({ details_submitted: false, payouts_enabled: false, external_accounts: { data: [] } })).state === 'in_progress', 'form not finished');
  const due = connectStatus(account({ payouts_enabled: false, requirements: { currently_due: ['individual.verification.document', 'external_account'], past_due: [] } }));
  assert(due.state === 'action_required', 'more information');
  assert(due.reason?.includes('an identity document') && due.reason.includes('bank account'), `plain words: ${due.reason}`);
  assert(connectStatus(account({ payouts_enabled: false })).state === 'in_review', 'checking');
  assert(connectStatus(account({ requirements: { disabled_reason: 'rejected.fraud' } })).state === 'rejected', 'rejected');
  const ok = connectStatus(account());
  assert(ok.state === 'verified' && ok.bank?.last4 === '6789' && ok.bank.currency === 'GBP', 'verified with bank');
  assert(connectStatus(account({ external_accounts: { data: [] } })).state !== 'verified', 'no bank, not verified');
});

Deno.test('requirement codes become short, unique phrases', () => {
  const words = describeRequirements(['representative.first_name', 'representative.dob.day', 'tos_acceptance.date', 'weird.code']);
  assert(JSON.stringify(words) === JSON.stringify(['your personal details', 'acceptance of Stripe terms', 'more information']), JSON.stringify(words));
});

Deno.test('bank row keeps only the last four digits and is verified only when Stripe says so', () => {
  const row = bankAccountRow('u1', connectStatus(account()), 'Fallback');
  assert(row.account_number === '•••• 6789' && row.is_verified && row.verification_status === 'verified', 'verified row');
  assert(row.stripe_external_account_id === 'ba_1' && row.payout_provider === 'stripe', 'Stripe ids');
  const pending = bankAccountRow('u1', connectStatus(account({ details_submitted: false, payouts_enabled: false, external_accounts: { data: [] } })), 'Club');
  assert(!pending.is_verified && pending.verification_status === 'pending' && pending.account_holder_name === 'Club', 'pending row');
});

Deno.test('sales go to the account only once Stripe has enabled it', async () => {
  assert(canReceiveSales(account()), 'full account');
  assert(canReceiveSales(account({ charges_enabled: false })), 'recipient account with transfers');
  assert(!canReceiveSales(account({ payouts_enabled: false })), 'payouts off');
  assert(!canReceiveSales(account({ charges_enabled: false, capabilities: { transfers: 'pending' } })), 'transfers pending');
  const stripe = (a: any) => ({ accounts: { retrieve: async () => a } });
  assert(await saleDestination(stripe(account()), 'acct_1') === 'acct_1', 'ready');
  assert(await saleDestination(stripe(account({ payouts_enabled: false })), 'acct_1') === undefined, 'stale account falls back');
  assert(await saleDestination(stripe(account()), null) === undefined, 'no account');
  assert(await saleDestination({ accounts: { retrieve: async () => { throw new Error('No such account'); } } }, 'acct_gone') === undefined, 'deleted account falls back');
});

function fakeDb(existing: any) {
  const writes: Record<string, any[]> = { upsert: [], profile: [] };
  const db = {
    from(table: string) {
      const q: any = {
        select() { return q; }, eq() { return q; },
        maybeSingle: async () => ({ data: table === 'profiles' ? { business_name: 'Club Ltd' } : existing }),
        upsert: async (row: any) => { writes.upsert.push(row); return { error: null }; },
        update(row: any) { writes.profile.push(row); return { eq: async () => ({ error: null }) }; },
      };
      return q;
    },
  };
  return { db, writes };
}

Deno.test('saving: profile gets the account only when ready; Paystack stays until Stripe is finished', async () => {
  let f = fakeDb({ payout_provider: 'stripe' });
  await saveConnectStatus(f.db, 'u1', account());
  assert(f.writes.profile[0].stripe_connected_account_id === 'acct_1', 'ready account on profile');
  assert(f.writes.upsert[0].is_verified === true, 'verified row saved');

  f = fakeDb({ payout_provider: 'stripe' });
  await saveConnectStatus(f.db, 'u1', account({ payouts_enabled: false }));
  assert(f.writes.profile[0].stripe_connected_account_id === null, 'unready account cleared from profile');

  f = fakeDb({ payout_provider: 'paystack' });
  await saveConnectStatus(f.db, 'u1', account({ details_submitted: false, payouts_enabled: false }));
  assert(f.writes.upsert.length === 0, 'Paystack account kept');
});
