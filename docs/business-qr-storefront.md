# Business QR storefront

Every business account gets a QR code. Scanning it opens a public web page,
`https://events.60secondsapp.io/b/<business id>`, where anyone can buy without an account:

| On the page | How it's paid |
|---|---|
| **Menu**: the business's permanent drinks and merchandise | Paid on the page (Stripe card, or Paystack card / bank transfer for NGN) |
| **Book a table**: the business's venue tables, with date, arrival time and party size | Deposit paid on the page; the booking is confirmed when payment succeeds |
| **Events & tickets**: upcoming public events with their tickets and prices | "Buy tickets" opens the existing event page, which already handles tickets, event tables and time slots |

After payment the guest gets the existing guest email: a PDF and a QR receipt per item, plus a tracking
code for `/guest-order`. Staff hand over drinks or merchandise by scanning the receipt from
**Orders → QR icon**, exactly like event products.

## For businesses (in the app)

- **Profile → QR code**: shows the code, with *Save / print / share QR image*, *Share link* and
  *Preview my page*. The code uses the business id, so changing the username never breaks printed codes.
- **Profile → Menu**: the permanent menu.
  - **Import from menu photos**: take a photo of each page of the printed menu, or choose up to 5
    photos. The phone reads names and printed prices locally with Apple Vision (iOS) or bundled
    ML Kit (Android), without an API key or photo upload. Nothing
    is saved until the business has checked the list: every name, price, section, description and
    type can be changed, items can be unticked, and items already on the menu are matched by name,
    so a new photo updates their prices instead of adding duplicates. Unpriced items and complex
    size columns may need to be added by hand. Check the suggested section and product type.
  - **Edit by hand at any time**: add, edit, hide, delete and reorder (↑ ↓) items, and group them
    into sections. Prices are in the profile's currency; guests pay a 4% service fee on top, as
    everywhere else. Imported items start with a stock of 100.
- Venue tables are managed as before (Tables). Guests can now book them from the QR page without an account.

## What changed

| Area | Change |
|---|---|
| `supabase/migrations/20261209110000_business_qr_storefront.sql` | `products.event_id` may be empty (permanent menu); `table_reservations.guest_id` may be empty (guest bookings); `reserve_menu_order`, `reserve_venue_booking`, `reserve_business_web_checkout` (retry-safe, like the event web checkout); `public_business_storefront` (public page data, no private fields) |
| `supabase/functions/business-storefront` + `_shared/web-business-checkout.ts` | Creates the Stripe/Paystack payment for menu and table purchases, and reports payment status |
| `app/b/[id].tsx`, `features/storefront/*` | The public page |
| `app/business/qr.tsx`, `app/business/menu.tsx`, business profile buttons | QR code and menu editor |
| `utils/business-storefront.ts` | Shared link, basket and price helpers |
| `supabase/migrations/20261209120000_menu_photo_import.sql` | `menu_section` and `menu_position` on products, a `food` product type, the private `menu-scans` photo bucket (each business uploads only into its own folder), and the QR page listing the menu by section in the business's order |
| `modules/native-menu-ocr`, `utils/menu-ocr.ts` | On-device OCR and conservative name/price extraction; autolinked on Android and iOS |
| `supabase/functions/menu-scan` + `_shared/menu-extraction.ts` | Legacy cloud scanner (no longer called by the app); shared price parsing |
| `features/menu-import/*`, `utils/menu-import.ts`, `app/business/menu.tsx` | Photo picking, the review-and-edit list, matching against the existing menu |
| Tests | `tests/business-storefront.sql` and `tests/menu-photo-import.sql` (database, added to `scripts/test-database.py`), `tests/business-storefront.test.cjs`, `tests/menu-photo-import.test.cjs` and `tests/menu-ocr.test.cjs` |

Payment confirmation, stock release on abandoned checkouts, receipts, emails and wallet credits all go
through the existing guest checkout code (`settle_verified_guest_payment`, `finish_guest_order`,
the Stripe/Paystack webhooks and reconcilers), which needed no changes.

## Deploy

1. Apply the migrations (`supabase db push`). First check that earlier migrations skipped on
   4 December have been applied in order.
2. Deploy the storefront function:
   ```bash
   supabase functions deploy business-storefront
   ```
3. Rebuild the native development app (`npm run android` or `npm run ios`); for iOS run
   `cd ios && pod install` first. Metro reload alone cannot install the new OCR module.
   Expo Go cannot load this custom module. The Android build bundles the Latin OCR model.
4. Deploy the web app (Vercel) so `/b/<id>` exists, then ship the app build with the QR and Menu screens.

Checkout uses the existing `STRIPE_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `PUBLIC_EVENT_BASE_URL` and
email settings. Menu photo reading needs no server secrets and works offline; saving the reviewed
items still needs a connection to Supabase. The web menu editor supports manual entry.

## Known limits

- **Event tickets are bought on the event page.** The QR page lists them with prices and links there,
  to reuse its time-slot table booking rather than duplicate it.
- **Menu reading can make mistakes**, especially with handwritten, dark or angled photos, or prices
  for several sizes. That is why every item is shown for checking before it is saved.
- **OCR is conservative.** Photograph one menu column at a time. Only rows with readable names
  and prices are imported; complex size columns and descriptions need manual review. Android's
  bundled model reads Latin scripts. Test real menus on both platforms before release.
- **Every menu item has a stock count.** Set a high number for items you never run out of.
- Venue booking QR codes (`RESERVATION:…`) use the existing owner-only check-in flow.
- Connected Stripe destinations are recorded before checkout creation, so verified settlement skips the wallet credit for destination charges.
