// What the bank screen shows for a business paid out through Stripe.
export type StripeSetupState = 'not_started' | 'in_progress' | 'action_required' | 'in_review' | 'verified' | 'rejected';

export type StripeSetupView = {
  title: string;
  body: string;
  button: { label: string; action: 'start' | 'dashboard' } | null;
  tone: 'good' | 'waiting' | 'needs_you' | 'bad';
};

export function stripeSetupView(state: StripeSetupState | string | null | undefined, reason?: string | null): StripeSetupView {
  switch (state) {
    case 'verified':
      return { title: 'Payouts ready', body: 'Stripe has verified your business and bank account. To change the bank, use your Stripe dashboard.',
        button: { label: 'Manage bank in Stripe', action: 'dashboard' }, tone: 'good' };
    case 'in_review':
      return { title: 'Stripe is checking your details', body: reason || 'This usually takes a few minutes, sometimes up to a few days.',
        button: { label: 'Open Stripe dashboard', action: 'dashboard' }, tone: 'waiting' };
    case 'action_required':
      return { title: 'Stripe needs more information', body: reason || 'Open Stripe to finish your setup.',
        button: { label: 'Continue Stripe setup', action: 'start' }, tone: 'needs_you' };
    case 'in_progress':
      return { title: 'Finish your Stripe setup', body: reason || 'Finish the Stripe form to add your bank account and verify your business.',
        button: { label: 'Continue Stripe setup', action: 'start' }, tone: 'needs_you' };
    case 'rejected':
      return { title: 'Stripe could not approve this account', body: reason || 'Contact Stripe support from the Stripe dashboard.',
        button: { label: 'Open Stripe dashboard', action: 'dashboard' }, tone: 'bad' };
    default:
      return { title: 'Set up payouts with Stripe',
        body: 'Stripe verifies your business and your bank account in a secure form, much like Paystack checks the account name. It takes about 5 minutes; have your ID and bank details ready.',
        button: { label: 'Set up payouts with Stripe', action: 'start' }, tone: 'needs_you' };
  }
}
