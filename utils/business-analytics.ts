// Shared helpers for the business analytics screen and its CSV export.
// Pure functions only, so they can be unit-tested.

export type PeriodPreset = '7d' | '30d' | '90d' | '12m';
export const PERIOD_PRESETS: { id: PeriodPreset; label: string; days: number }[] = [
  { id: '7d', label: '7 days', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '12m', label: '12 months', days: 365 },
];

export type MoneyRow = {
  currency: string; gross: number; net: number | null; fees: number | null; discounts: number; refunds: number;
  refundCount: number; orders: number; itemsSold: number; averageOrder: number | null; previousGross: number; previousOrders: number;
};
export type TimelineRow = { day: string; currency: string; gross: number; orders: number };
export type ProductRow = { productId: string | null; name: string; type: string; currency: string; quantity: number; revenue: number; orders: number };
export type CategoryRow = { type: string; currency: string; quantity: number; revenue: number };
export type TopCustomer = { currency: string; name: string; member: boolean; orders: number; spent: number };
export type HeatCell = { weekday: number; hour: number; orders: number };
export type EventRow = {
  id: string; name: string; startDate: string; currency: string; revenue: number; orders: number;
  ticketsSold: number; ticketsAvailable: number; ticketsScanned: number; views: number; past: boolean;
};
export type AnalyticsReport = {
  period: { start: string; end: string; previousStart: string; timezone: string };
  money: MoneyRow[];
  timeline: TimelineRow[];
  products: ProductRow[];
  categories: CategoryRow[];
  customers: { total: number; new: number; returning: number; members: number; guests: number; repeatInPeriod: number; previousTotal: number } | null;
  topCustomers: TopCustomer[];
  places: { cities: { name: string; customers: number }[]; countries: { name: string; customers: number }[] };
  heatmap: HeatCell[];
  attendance: {
    tickets: { issued: number; scanned: number };
    products: { issued: number; collected: number };
    eventTables: { bookings: number; seats: number; checkedInSeats: number };
    venueTables: { bookings: number; confirmed: number; checkedIn: number; noShows: number; cancelled: number; averageParty: number | null };
  };
  events: EventRow[];
  views: {
    total: number; uniqueViewers: number; previousTotal: number;
    bySubject: { event: number; video: number; storefront: number }; bySource: { app: number; web: number };
    daily: { day: string; views: number }[];
  };
  generatedAt: string;
};

/** The selected period ends now; the server compares it with the same length just before. */
export function periodRange(preset: PeriodPreset, now: Date = new Date()): { start: Date; end: Date } {
  const days = PERIOD_PRESETS.find(p => p.id === preset)?.days ?? 30;
  return { start: new Date(now.getTime() - days * 86_400_000), end: now };
}

/** Percentage change; null when there is nothing to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** The currency with the most sales leads the screen; others are one tap away. */
export function currenciesBySales(money: MoneyRow[]): string[] {
  return [...money].sort((a, b) => (b.gross || 0) - (a.gross || 0)).map(row => row.currency);
}

const isoDay = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

/**
 * Daily sales for one currency with the missing days filled in. Periods longer
 * than 92 days are grouped into weeks (starting Monday) so bars stay readable.
 */
export function salesSeries(rows: TimelineRow[], currency: string, startDay: string, endDay: string): { label: string; start: string; gross: number; orders: number }[] {
  const byDay = new Map(rows.filter(r => r.currency === currency).map(r => [r.day.slice(0, 10), r]));
  const days: { start: string; gross: number; orders: number }[] = [];
  const end = new Date(`${endDay}T00:00:00Z`);
  for (let d = new Date(`${startDay}T00:00:00Z`); d <= end; d = new Date(d.getTime() + 86_400_000)) {
    const key = isoDay(d);
    const row = byDay.get(key);
    days.push({ start: key, gross: row ? Number(row.gross) : 0, orders: row ? Number(row.orders) : 0 });
  }
  const label = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (days.length <= 92) return days.map(d => ({ ...d, label: label(d.start) }));
  const weeks = new Map<string, { start: string; gross: number; orders: number }>();
  for (const d of days) {
    const date = new Date(`${d.start}T00:00:00Z`);
    const monday = isoDay(new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86_400_000));
    const week = weeks.get(monday) || { start: monday, gross: 0, orders: 0 };
    week.gross += d.gross; week.orders += d.orders;
    weeks.set(monday, week);
  }
  return [...weeks.values()].map(w => ({ ...w, gross: Math.round(w.gross * 100) / 100, label: `w/c ${label(w.start)}` }));
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** 7 × 24 grid (Monday first) with a 0–4 level per cell; level 0 means no orders. */
export function heatmapGrid(cells: HeatCell[]): { orders: number; level: number }[][] {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ orders: 0, level: 0 })));
  for (const c of cells) {
    if (c.weekday >= 1 && c.weekday <= 7 && c.hour >= 0 && c.hour <= 23) grid[c.weekday - 1][c.hour].orders += Number(c.orders) || 0;
  }
  const max = Math.max(0, ...grid.flat().map(c => c.orders));
  if (max > 0) for (const row of grid) for (const c of row) c.level = c.orders === 0 ? 0 : Math.max(1, Math.ceil((c.orders / max) * 4));
  return grid;
}

export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00–${String((hour + 1) % 24).padStart(2, '0')}:00`;
}

/** "Fridays 22:00–23:00" for the busiest hour, or null with no orders. */
export function busiestTime(cells: HeatCell[]): { weekday: string; hour: string; orders: number } | null {
  const best = [...cells].filter(c => c.orders > 0).sort((a, b) => b.orders - a.orders || a.weekday - b.weekday || a.hour - b.hour)[0];
  return best ? { weekday: WEEKDAYS[best.weekday - 1], hour: hourLabel(best.hour), orders: best.orders } : null;
}

export function ratio(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

export const TYPE_LABELS: Record<string, string> = {
  ticket: 'Tickets', drink: 'Drinks', food: 'Food', merchandise: 'Merchandise', table: 'Tables', reservation: 'Reservations', other: 'Other',
};
export const typeLabel = (type: string) => TYPE_LABELS[type] || TYPE_LABELS.other;

// ---- CSV ------------------------------------------------------------------

export const EXPORT_COLUMNS = [
  ['order_number', 'Order'], ['ordered_at', 'Date (local time)'], ['payment_status', 'Payment'], ['buyer_type', 'Buyer type'],
  ['buyer', 'Buyer'], ['event_name', 'Event'], ['item', 'Item'], ['item_type', 'Type'], ['quantity', 'Quantity'],
  ['unit_price', 'Unit price'], ['line_total', 'Line total'], ['order_total', 'Order total'], ['order_fee', 'Platform fee'],
  ['order_net', 'Your earnings'], ['order_discount', 'Discount'], ['currency', 'Currency'],
] as const;

/** One CSV cell. Text that a spreadsheet would run as a formula is neutralised. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'number' ? String(value) : String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with a byte-order mark so Excel opens accented names correctly. */
export function toCsv(rows: Record<string, unknown>[]): string {
  const header = EXPORT_COLUMNS.map(([, title]) => csvCell(title)).join(',');
  const lines = rows.map(row => EXPORT_COLUMNS.map(([key]) => csvCell(row[key])).join(','));
  return `﻿${[header, ...lines].join('\r\n')}\r\n`;
}

export function exportFileName(preset: PeriodPreset, now: Date = new Date()): string {
  return `60seconds-sales-${preset}-${isoDay(now)}.csv`;
}
