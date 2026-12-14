// Bill maths shared by the guest page and tests.
import { currencyDigits } from '@/utils/commerce-rules';

export const TIP_CHOICES = [0, 5, 10, 15] as const;

/** A tip as a percentage of the bill, rounded to the currency's smallest unit. */
export function tipFor(total: number, percent: number, currency: string): number {
  const digits = currencyDigits(currency);
  const factor = 10 ** digits;
  return Math.round(total * percent / 100 * factor) / factor;
}

/** Items of a tab, newest round first, without removed ones unless asked. */
export function rounds<T extends { round: number; status: string }>(items: T[], includeVoid = false): { round: number; items: T[] }[] {
  const map = new Map<number, T[]>();
  for (const i of items) if (includeVoid || i.status !== 'void') map.set(i.round, [...(map.get(i.round) ?? []), i]);
  return [...map.entries()].sort((a, b) => b[0] - a[0]).map(([round, list]) => ({ round, items: list }));
}
