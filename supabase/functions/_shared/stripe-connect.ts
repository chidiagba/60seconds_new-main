// Stripe payouts for businesses outside Nigeria.
//
// Businesses get a Stripe Express account. Stripe's own onboarding form collects and verifies their
// identity and bank account; platforms cannot add bank accounts to Express accounts through the API
// (only accounts whose requirement_collection is "application", i.e. Custom accounts). This module
// turns the Stripe account into what the app shows and what business_bank_accounts stores.

export type StripeConnectState = 'not_started' | 'in_progress' | 'action_required' | 'in_review' | 'verified' | 'rejected';
export type StripeConnectStatus = {
  state: StripeConnectState;
  reason: string | null;
  accountId: string | null;
  payoutsEnabled: boolean;
  bank: { id: string; bankName: string; last4: string; currency: string; country: string; holder: string | null } | null;
  due: string[];
};

const FIELD_LABELS: Array<[RegExp, string]> = [
  [/^external_account/, 'bank account'],
  [/representative|person_|individual\.(first|last)_name|individual\.dob/, 'your personal details'],
  [/verification\.document|verification\.additional_document/, 'an identity document'],
  [/business_profile/, 'business details'],
  [/company\./, 'company details'],
  [/tos_acceptance/, 'acceptance of Stripe terms'],
  [/address/, 'an address'],
  [/phone/, 'a phone number'],
];

/** Plain words for Stripe's requirement codes, without duplicates. */
export function describeRequirements(codes: string[]): string[] {
  const out: string[] = [];
  for (const code of codes) {
    const label = FIELD_LABELS.find(([re]) => re.test(code))?.[1] ?? 'more information';
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

export function connectStatus(account: any | null): StripeConnectStatus {
  if (!account?.id) return { state: 'not_started', reason: null, accountId: null, payoutsEnabled: false, bank: null, due: [] };
  const banks = (account.external_accounts?.data ?? []).filter((x: any) => x?.object === 'bank_account');
  const preferred = banks.find((x: any) => x.default_for_currency) ?? banks[0];
  const bank = preferred ? {
    id: String(preferred.id), bankName: String(preferred.bank_name || 'Bank account'), last4: String(preferred.last4 || ''),
    currency: String(preferred.currency || '').toUpperCase(), country: String(preferred.country || account.country || '').toUpperCase(),
    holder: preferred.account_holder_name ? String(preferred.account_holder_name) : null,
  } : null;
  const req = account.requirements ?? {};
  const disabled = String(req.disabled_reason || '');
  const dueCodes: string[] = [...(req.past_due ?? []), ...(req.currently_due ?? [])];
  const due = describeRequirements(dueCodes);
  const transfers = account.capabilities?.transfers;
  const base = { accountId: String(account.id), payoutsEnabled: account.payouts_enabled === true, bank, due };

  if (disabled.startsWith('rejected')) {
    return { ...base, state: 'rejected', reason: 'Stripe could not approve this account. Contact Stripe support from the Stripe dashboard.' };
  }
  if (!account.details_submitted) {
    return { ...base, state: 'in_progress', reason: 'Finish the Stripe form to add your bank account and verify your business.' };
  }
  if (account.payouts_enabled && transfers === 'active' && bank) {
    return { ...base, state: 'verified', reason: null };
  }
  if (dueCodes.length || disabled === 'requirements.past_due') {
    return { ...base, state: 'action_required', reason: `Stripe needs ${due.join(', ') || 'more information'} before payouts can start.` };
  }
  return { ...base, state: 'in_review', reason: 'Stripe is checking your details. This usually takes a few minutes, sometimes up to a few days.' };
}

/** The row business_bank_accounts keeps for a Stripe account (full bank numbers stay with Stripe). */
export function bankAccountRow(userId: string, status: StripeConnectStatus, fallbackName: string) {
  const verified = status.state === 'verified';
  return {
    user_id: userId,
    bank_name: status.bank?.bankName || 'Stripe (bank not added yet)',
    account_holder_name: status.bank?.holder || fallbackName || 'Business',
    account_number: status.bank?.last4 ? `•••• ${status.bank.last4}` : 'pending',
    routing_number: null, iban: null, swift_code: null,
    country: status.bank?.country || 'Unknown', country_code: status.bank?.country || null,
    currency: status.bank?.currency || null,
    payout_provider: 'stripe',
    is_verified: verified,
    verification_status: verified ? 'verified' : status.state === 'rejected' ? 'failed' : 'pending',
    verification_reason: status.reason,
    verification_source: 'stripe_connect',
    verified_at: verified ? new Date().toISOString() : null,
    is_active: true, is_primary: true,
    stripe_connected_account_id: status.accountId,
    stripe_external_account_id: status.bank?.id ?? null,
    bank_code: null, paystack_recipient_code: null, paystack_recipient_id: null, paystack_subaccount_code: null, paystack_subaccount_id: null,
  };
}

/** A sale can be sent straight to this account (destination charge) once Stripe has verified it. */
export function canReceiveSales(account: any | null): boolean {
  return !!account && account.payouts_enabled === true && (account.charges_enabled === true || account.capabilities?.transfers === 'active');
}

/**
 * The connected account to send a sale to, or undefined to collect on the platform. The platform
 * then credits the business's wallet and pays out on withdrawal, so an unfinished Stripe setup
 * never blocks a customer from paying.
 */
export async function saleDestination(stripe: { accounts: { retrieve(id: string): Promise<any> } }, accountId: string | null | undefined): Promise<string | undefined> {
  const id = String(accountId || '').trim();
  if (!id) return undefined;
  try { return canReceiveSales(await stripe.accounts.retrieve(id)) ? id : undefined; }
  catch { return undefined; }
}

/**
 * Stores what Stripe says about a business's account. The account goes on the profile (where
 * checkouts look for it) only while Stripe has verified it; otherwise sales go through the wallet.
 */
export async function saveConnectStatus(db: any, userId: string, account: any, fallbackName = ''): Promise<StripeConnectStatus> {
  const status = connectStatus(account);
  if (!fallbackName) {
    const { data: profile } = await db.from('profiles').select('business_name,full_name').eq('id', userId).maybeSingle();
    fallbackName = String(profile?.business_name || profile?.full_name || '');
  }
  const { data: existing } = await db.from('business_bank_accounts').select('payout_provider,stripe_connected_account_id').eq('user_id', userId).maybeSingle();
  // A business paid through Paystack keeps that account; Stripe only takes over once its form is done.
  const keepPaystack = existing?.payout_provider === 'paystack' && !account?.details_submitted;
  if (!keepPaystack) {
    const { error } = await db.from('business_bank_accounts').upsert(bankAccountRow(userId, status, fallbackName), { onConflict: 'user_id' });
    if (error) throw new Error('Could not save the payout account');
  }
  const { error: profileError } = await db.from('profiles')
    .update({ stripe_connected_account_id: canReceiveSales(account) ? status.accountId : null })
    .eq('id', userId);
  if (profileError) throw new Error('Could not save the payout account');
  return status;
}
