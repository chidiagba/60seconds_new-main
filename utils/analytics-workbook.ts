// Turns an analytics report (and optionally every sales line) into an Excel workbook.
// Used by the app (download / share) and by the email-analytics-report function,
// so the emailed file is identical to the downloaded one.
import {
  EXPORT_COLUMNS, WEEKDAYS, currenciesBySales, hourLabel, percentChange, ratio, typeLabel, type AnalyticsReport,
} from './business-analytics.ts';
import { buildXlsx, type Cell, type CellStyle, type Sheet } from './xlsx-writer.ts';

export type WorkbookInfo = { businessName?: string | null; periodLabel: string };

const h = (value: string): Cell => ({ value, style: 'header' });
const b = (value: string): Cell => ({ value, style: 'bold' });
const st = (value: number | null | undefined, style: CellStyle): Cell => ({ value: value ?? null, style });
const money = (v: number | null | undefined) => st(v === null || v === undefined ? null : Number(v), 'money');
const int = (v: number | null | undefined) => st(v === null || v === undefined ? null : Number(v), 'integer');
/** Percent cells hold fractions (0.125 shows as 12.50%). Inputs here are already percentages. */
const pct = (v: number | null | undefined) => st(v === null || v === undefined ? null : Number(v) / 100, 'percent');
const day = (iso: string) => String(iso || '').slice(0, 10);

function header(title: string, info: WorkbookInfo, report: AnalyticsReport): Cell[][] {
  return [
    [{ value: title, style: 'title' }],
    [{ value: `${info.businessName ? `${info.businessName} · ` : ''}${info.periodLabel}: ${day(report.period.start)} to ${day(report.period.end)} (${report.period.timezone})`, style: 'note' }],
    [],
  ];
}

export function analyticsSheets(report: AnalyticsReport, info: WorkbookInfo, salesLines?: Record<string, unknown>[] | null): Sheet[] {
  const currencies = currenciesBySales(report.money);
  const sheets: Sheet[] = [];

  // Summary
  const summary: Cell[][] = header('Sales summary', info, report);
  summary.push(['Currency', 'Sales', 'Your earnings', 'Platform fees', 'Discounts', 'Refunds', 'Refunded orders', 'Orders', 'Items sold', 'Average order', 'Sales, previous period', 'Change'].map(h));
  for (const c of currencies) {
    const m = report.money.find(row => row.currency === c)!;
    summary.push([c, money(m.gross), money(m.net), money(m.fees), money(m.discounts), money(m.refunds), int(m.refundCount), int(m.orders),
      int(m.itemsSold), money(m.averageOrder), money(m.previousGross), pct(percentChange(m.gross, m.previousGross))]);
  }
  if (!currencies.length) summary.push([{ value: 'No paid sales in this period.', style: 'note' }]);
  summary.push([]);
  const cust = report.customers;
  const busiest = [...report.heatmap].filter(c => c.orders > 0).sort((a, b2) => b2.orders - a.orders)[0];
  summary.push([b('Customers'), int(cust?.total ?? 0)], ['New customers', int(cust?.new ?? 0)], ['Returning customers', int(cust?.returning ?? 0)]);
  summary.push([b('Views'), int(report.views.total)], ['Unique viewers', int(report.views.uniqueViewers)]);
  summary.push(['Busiest time', busiest ? `${WEEKDAYS[busiest.weekday - 1]} ${hourLabel(busiest.hour)} (${busiest.orders} orders)` : '—']);
  summary.push([], [{ value: `Generated ${String(report.generatedAt).slice(0, 16).replace('T', ' ')}. Earnings are after the platform fee. Each currency is reported separately.`, style: 'note' }]);
  sheets.push({ name: 'Summary', rows: summary, widths: [22, 14, 14, 14, 12, 12, 15, 10, 11, 14, 20, 10], freezeRows: 4 });

  // Sales by day
  const timeline = [...report.timeline].sort((a, b2) => a.day.localeCompare(b2.day) || a.currency.localeCompare(b2.currency));
  sheets.push({ name: 'Sales by day', freezeRows: 1, widths: [14, 10, 14, 10], rows: [
    ['Date', 'Currency', 'Sales', 'Orders'].map(h),
    ...timeline.map(r => [day(r.day), r.currency, money(r.gross), int(r.orders)]),
  ] });

  // Products
  const totals = new Map(report.money.map(m => [m.currency, Number(m.gross) || 0]));
  const productRevenue = new Map<string, number>();
  for (const p of report.products) productRevenue.set(p.currency, (productRevenue.get(p.currency) || 0) + Number(p.revenue));
  sheets.push({ name: 'Products', freezeRows: 1, widths: [34, 14, 10, 10, 14, 10, 16], rows: [
    ['Product', 'Type', 'Currency', 'Quantity', 'Revenue', 'Orders', 'Share of sales'].map(h),
    ...report.products.map(p => [p.name, typeLabel(p.type), p.currency, int(p.quantity), money(p.revenue), int(p.orders),
      pct(ratio(Number(p.revenue), productRevenue.get(p.currency) || totals.get(p.currency) || 0))]),
  ] });
  sheets.push({ name: 'Categories', freezeRows: 1, widths: [16, 10, 10, 14], rows: [
    ['Category', 'Currency', 'Quantity', 'Revenue'].map(h),
    ...report.categories.map(c => [typeLabel(c.type), c.currency, int(c.quantity), money(c.revenue)]),
  ] });

  // Customers
  const customers: Cell[][] = [
    ['Customers', 'Count'].map(h),
    ['Total', int(cust?.total ?? 0)], ['New', int(cust?.new ?? 0)], ['Returning', int(cust?.returning ?? 0)],
    ['Bought more than once in this period', int(cust?.repeatInPeriod ?? 0)], ['App members', int(cust?.members ?? 0)],
    ['Guests (no account)', int(cust?.guests ?? 0)], ['Previous period', int(cust?.previousTotal ?? 0)], [],
    ['Top customers', 'Member', 'Orders', 'Spent', 'Currency'].map(h),
    ...report.topCustomers.map(t => [t.name, t.member ? 'Yes' : 'Guest', int(t.orders), money(t.spent), t.currency]),
    [], ['City', 'Customers'].map(h), ...report.places.cities.map(c => [c.name, int(c.customers)]),
    [], ['Country', 'Customers'].map(h), ...report.places.countries.map(c => [c.name, int(c.customers)]),
  ];
  sheets.push({ name: 'Customers', rows: customers, widths: [36, 10, 10, 14, 10] });

  // Busiest times: weekday × hour
  const grid = WEEKDAYS.map(() => Array<number>(24).fill(0));
  for (const c of report.heatmap) if (c.weekday >= 1 && c.weekday <= 7 && c.hour >= 0 && c.hour < 24) grid[c.weekday - 1][c.hour] += Number(c.orders) || 0;
  sheets.push({ name: 'Busiest times', freezeRows: 1, widths: [8, ...Array(24).fill(6), 9], rows: [
    [h('Orders'), ...Array.from({ length: 24 }, (_, i) => h(String(i).padStart(2, '0'))), h('Total')],
    ...grid.map((row, i) => [b(WEEKDAYS[i]), ...row.map(v => int(v)), int(row.reduce((s, v) => s + v, 0))]),
    [], [{ value: `Hours are local time in ${report.period.timezone}; 22 means 22:00–23:00.`, style: 'note' }],
  ] });

  // Events and attendance
  const a = report.attendance;
  const events: Cell[][] = [
    ['Event', 'Date', 'Currency', 'Revenue', 'Orders', 'Tickets sold', 'Tickets available', 'Sold', 'Scanned in', 'Turnout', 'Views'].map(h),
    ...report.events.map(e => [e.name, day(e.startDate), e.currency, money(e.revenue), int(e.orders), int(e.ticketsSold), int(e.ticketsAvailable),
      pct(ratio(e.ticketsSold, e.ticketsSold + e.ticketsAvailable)), int(e.ticketsScanned), pct(ratio(e.ticketsScanned, e.ticketsSold)), int(e.views)]),
    [],
    ['Attendance', 'Issued / booked', 'Used / checked in', 'Rate'].map(h),
    ['Tickets', int(a.tickets.issued), int(a.tickets.scanned), pct(ratio(a.tickets.scanned, a.tickets.issued))],
    ['Drinks and products collected', int(a.products.issued), int(a.products.collected), pct(ratio(a.products.collected, a.products.issued))],
    ['Event table seats', int(a.eventTables.seats), int(a.eventTables.checkedInSeats), pct(ratio(a.eventTables.checkedInSeats, a.eventTables.seats))],
    ['Venue table bookings', int(a.venueTables.bookings), int(a.venueTables.checkedIn), pct(ratio(a.venueTables.checkedIn, a.venueTables.bookings))],
    ['Venue tables: confirmed', int(a.venueTables.confirmed)], ['Venue tables: no-shows', int(a.venueTables.noShows)],
    ['Venue tables: cancelled', int(a.venueTables.cancelled)], ['Average party size', st(a.venueTables.averageParty, 'decimal')],
  ];
  sheets.push({ name: 'Events', rows: events, freezeRows: 1, widths: [34, 12, 10, 14, 10, 12, 16, 9, 11, 10, 9] });

  // Views
  const v = report.views;
  sheets.push({ name: 'Views', widths: [22, 12], rows: [
    ['Views', 'Count'].map(h),
    ['Total', int(v.total)], ['Unique viewers', int(v.uniqueViewers)], ['Previous period', int(v.previousTotal)],
    ['Change', pct(percentChange(v.total, v.previousTotal))],
    ['Events', int(v.bySubject.event)], ['Videos', int(v.bySubject.video)], ['Storefront (QR menu)', int(v.bySubject.storefront)],
    ['In the app', int(v.bySource.app)], ['On the web', int(v.bySource.web)], [],
    ['Date', 'Views'].map(h), ...v.daily.map(d => [day(d.day), int(d.views)]),
    [], [{ value: 'A device counts once per item per day; your own views are not counted.', style: 'note' }],
  ] });

  // Every order line
  if (salesLines) {
    const moneyKeys = new Set(['unit_price', 'line_total', 'order_total', 'order_fee', 'order_net', 'order_discount']);
    sheets.push({ name: 'Sales lines', freezeRows: 1, widths: [14, 18, 11, 11, 26, 26, 30, 13, 9, 11, 11, 12, 12, 13, 10, 9],
      rows: [
        EXPORT_COLUMNS.map(([, title]) => h(title)),
        ...salesLines.map(row => EXPORT_COLUMNS.map(([key]): Cell => {
          const value = row[key];
          if (value === null || value === undefined) return null;
          if (moneyKeys.has(key)) return money(Number(value));
          if (key === 'quantity') return int(Number(value));
          if (key === 'item_type') return typeLabel(String(value));
          return String(value);
        })),
      ] });
  }
  return sheets;
}

export function buildAnalyticsWorkbook(report: AnalyticsReport, info: WorkbookInfo, salesLines?: Record<string, unknown>[] | null): Uint8Array {
  return buildXlsx(analyticsSheets(report, info, salesLines), { title: `Sales report ${info.periodLabel}`, creator: info.businessName || '60seconds' });
}

export function workbookFileName(preset: string, now: Date = new Date()): string {
  return `60seconds-report-${preset}-${now.toISOString().slice(0, 10)}.xlsx`;
}
