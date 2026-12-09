# Business analytics

Business accounts open **Profile → Analytics** to see real figures for what they sold through 60seconds.
This replaces the previous Analytics screen, which showed generated sample numbers.

## What businesses see

Choose a period (7 days, 30 days, 90 days, 12 months). Every figure is compared with the previous period
of the same length. Businesses that sell in more than one currency switch currency with a tap; amounts are
never added across currencies.

| Tab | Contents |
|---|---|
| **Overview** | Sales, orders, customers and average order, with change vs the previous period; sales per day (per week for 12 months), tap a bar for the day's figures or switch to a table; highlights (best seller, busiest hour, new vs returning); views of event pages, videos and the QR page, visitors, and a rough orders-per-100-visitors figure |
| **Products** | Sales by category (tickets, drinks, food, merchandise, tables); top products and services by sales; each event starting in the period with sales, orders, tickets sold vs available, tickets scanned at the door and web page views |
| **Customers** | New vs returning; app members vs guests; share who bought more than once; spend per customer; top 10 customers by spend (members by name, guests by shortened email such as `a***@example.com`); top cities and countries (from app members' profiles) |
| **Timing** | Orders by weekday and hour in the business's time zone (heatmap, tap a square); tickets scanned, drinks and items collected, event table seats checked in; venue table bookings, check-ins, no-shows, cancellations and average party size |
| **Money** | Per currency: sales (what guests paid), platform fees, refunds, **your earnings** (what the wallet is credited), discount codes used; **Export sales (CSV)** |

The CSV export has one row per item sold (order, local date and time, payment status, buyer type,
buyer, event, item, type, quantity, unit price, line total, order total, platform fee, earnings, discount,
currency). It opens correctly in Excel and Google Sheets, and cells that a spreadsheet would treat as a
formula are neutralised.

## How the figures are worked out

- **Sales** count paid and refunded orders (refunds are shown separately). Product and category sales are
  item prices including the 4% service fee guests pay, from paid orders only.
- **Your earnings** use exactly the wallet's rule: `payment_metadata.net_amount`, otherwise total ÷ 1.04.
  So sales − fees − refunds = earnings, and earnings match wallet credits.
- **Customers** are app accounts, or guest email addresses for guests. *New* means their first paid order
  with this business is in the period.
- **Times** use the phone's time zone.
- **Attendance** covers events and bookings that have already taken place in the period.
- **Views** are anonymous. The app keeps a random code on the device; the database stores only a hash of
  it. Each visitor counts once per page per day, a business's own visits are excluded, one device can add at
  most 300 views a day, and views older than 13 months can be deleted with `purge_old_content_views()`.
  Views are counted from this release onwards. Event-page views come from the web page; in the app,
  videos are counted when they appear in the feed or are opened.

## Files

| File | Purpose |
|---|---|
| `supabase/migrations/20261209100000_business_analytics.sql` | `business_analytics()`, `business_sales_export()`, `content_views`, `record_content_view()`, `purge_old_content_views()`, helpers and indexes |
| `app/business/analytics.tsx` | The screen (replaces the mock one) |
| `features/analytics/charts.tsx`, `features/analytics/api.ts` | Charts; loading and CSV export |
| `utils/business-analytics.ts` | Period, comparison, chart and CSV helpers |
| `utils/view-tracking.ts` | Anonymous view counting; used by the video feeds, the video page and the web event page |
| `app/legal/privacy.tsx` | New section on views and business analytics |
| Removed | `store/analytics-store.ts`, `types/analytics.ts`, `components/analytics/*` (mock data) |
| Tests | `tests/business-analytics.sql` (added to `scripts/test-database.py`), `tests/business-analytics.test.cjs` |

## Deploy

1. Apply the migration (`supabase db push`).
2. Optional: schedule `select public.purge_old_content_views();` monthly with `pg_cron`.
3. Ship the app and web build. No new secrets or backend functions.

## Speed

Measured on a test database with one business holding 100,000 orders, 3,000 ticket receipts and 50,000
views: 12 months loads in about 2 seconds, 30–90 days in under 1 second, and the 12-month export in
0.3 seconds. Supabase's default limit for app requests is 8 seconds.

## Limits

- **Views start at zero.** Nothing was recorded before this release, so view figures and the visitor ratio
  build up over time.
- **Orders per 100 visitors is approximate.** Some buyers never open a counted page, such as app buyers
  who go straight to checkout.
- **Locations come only from app members' profiles.** Guests don't share one.
- **Ages aren't shown.** The app doesn't record age; the old screen's age and gender charts were sample
  data and have been removed.
- **Up to 60 events per period are listed**, and the CSV export stops at 50,000 rows. Use a shorter period
  for very busy businesses.
- **Staff accounts can't see analytics.** They are only available to the business account itself.
