import type { CheckoutPaymentOption, CheckoutPaymentMethodId } from './checkout-payment-methods.ts';
export type WebBuyerRegion = 'NG' | 'OTHER';
export function webPaymentOptions(region: WebBuyerRegion, currency: string): CheckoutPaymentOption[] {
  if (region === 'NG' && currency.toUpperCase() === 'NGN') return [
    { id: 'paystack_card', provider: 'paystack', channel: 'card', label: 'Card · Paystack' },
    { id: 'paystack_transfer', provider: 'paystack', channel: 'bank_transfer', label: 'Bank transfer · Paystack' },
  ];
  return [{ id: 'stripe_card', provider: 'stripe', label: 'Card · Stripe' }];
}
export function webPaymentRoute(region: unknown, currency: string, method: unknown) {
  if (region !== 'NG' && region !== 'OTHER') throw new Error('Choose where you are paying from.');
  const route = webPaymentOptions(region, currency).find(option => option.id === method);
  if (!route) throw new Error('Choose an available payment method.');
  return route;
}
export function validWebAttempt(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
/** Seat keys look like "<section key>:<row>:<seat>", e.g. "VIP:C:12". */
export const SEAT_KEY = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,19}:[A-Z0-9]{1,4}:[1-9][0-9]{0,2}$/;

/**
 * Cleans a basket: known ids, whole quantities, duplicates merged. Chosen seats travel with their
 * item; when seats are given, their count must match the quantity.
 */
export function webCheckoutItems(value: unknown, max: number): { id: string; quantity: number; seats?: string[] }[] {
  if (!Array.isArray(value) || value.length > max) throw new Error('Invalid basket.');
  const quantities = new Map<string, number>();
  const seats = new Map<string, Set<string>>();
  for (const item of value) {
    if (!item || typeof item.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.id)
      || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 500) throw new Error('Invalid basket.');
    const id = item.id.toLowerCase();
    quantities.set(id, (quantities.get(id) || 0) + item.quantity);
    if (item.seats !== undefined) {
      if (!Array.isArray(item.seats) || item.seats.length > 20 || !item.seats.every((seat: unknown) => typeof seat === 'string' && SEAT_KEY.test(seat))) {
        throw new Error('Invalid seat selection.');
      }
      const set = seats.get(id) ?? new Set<string>();
      for (const seat of item.seats) {
        if (set.has(seat)) throw new Error('The same seat was chosen twice.');
        set.add(seat);
      }
      seats.set(id, set);
    }
  }
  return [...quantities].sort(([a], [b]) => a.localeCompare(b)).map(([id, quantity]) => {
    const chosen = seats.get(id);
    if (!chosen) return { id, quantity };
    if (chosen.size !== quantity) throw new Error('Choose one seat for each ticket.');
    return { id, quantity, seats: [...chosen].sort() };
  });
}
export type WebMethod = CheckoutPaymentMethodId;
