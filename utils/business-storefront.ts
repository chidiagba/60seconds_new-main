// Shared helpers for a business's QR storefront page.
import { currencyDigits, markedPrice } from './commerce-rules';

export const PUBLIC_WEB_BASE_URL = 'https://events.60secondsapp.io';

/** The link a business's QR code points to. Uses the id, so renaming never breaks printed codes. */
export function storefrontUrl(businessId: string, base: string = PUBLIC_WEB_BASE_URL): string {
  return `${base.replace(/\/+$/, '')}/b/${businessId}`;
}

export type StorefrontItem = {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  currency?: string;
  type: string;
  imageUrl?: string | null;
  available: number;
  section?: string | null;
};

export type StorefrontEvent = {
  id: string;
  name: string;
  startDate: string;
  endDate?: string | null;
  locationName?: string | null;
  imageUrl?: string | null;
  currency: string;
  hasTables: boolean;
  products: StorefrontItem[];
};

export type Storefront = {
  business: {
    id: string; name: string; username?: string | null; avatarUrl?: string | null; description?: string | null;
    address?: string | null; city?: string | null; website?: string | null; hours?: unknown; currency: string;
  };
  menu: StorefrontItem[];
  events: StorefrontEvent[];
};

export type BasketLine<T> = T & { quantity: number };

/** Items with a positive quantity, in the order they are listed. */
export function basketLines<T extends { id: string }>(items: T[], quantities: Record<string, number>): BasketLine<T>[] {
  return items.filter(item => (quantities[item.id] || 0) > 0).map(item => ({ ...item, quantity: quantities[item.id] }));
}

/** What the guest pays: each unit price includes the 4% platform fee, rounded as the server does. */
export function basketTotal(lines: { price: number; quantity: number }[], currency: string): number {
  const digits = currencyDigits(currency);
  const total = lines.reduce((sum, line) => sum + markedPrice(Number(line.price), currency) * line.quantity, 0);
  return Number(total.toFixed(digits));
}

/** One checkout takes one currency; returns null when the basket mixes currencies. */
export function basketCurrency(lines: { currency?: string | null }[], fallback = 'USD'): string | null {
  const currencies = new Set(lines.map(line => (line.currency || fallback).toUpperCase()));
  return currencies.size > 1 ? null : [...currencies][0] || fallback.toUpperCase();
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(currencyDigits(currency))} ${currency}`;
  }
}
