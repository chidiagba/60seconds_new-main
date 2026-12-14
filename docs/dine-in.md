# Dine-in: order at the table, pay at the end

## For the venue
1. Add your tables under **Profile → Floor plan & tables**.
2. Open **Profile → Dine-in orders** and switch on **Order at the table**.
3. Go to **Table QR codes**, then print each table's code and put it on that table.
4. Optional: under **Kitchen screens**, create a link for the kitchen (food), the bar (drinks) or everything. Open the link on a tablet or computer there; it updates every few seconds and needs no sign-in. You can remove a link at any time.

## During service
- **New tables.** A guest scans the table QR and starts a tab. You get a notification "Table 5: new guests", and the tab shows as **New · waiting for you**.
  - **Accept** it once you can see the guests are really seated there. Only then is their first order prepared.
  - **Decline** it if they aren't seated there.
- **Orders.** Each order round reaches you as a notification and appears on the kitchen or bar screen.
  - Tap an item to mark it Preparing, Ready or Served, or to remove it from the bill. Removing an item returns its stock.
  - Kitchen screens can mark items Preparing, Ready and Served, but can't remove anything.
- **Guests without phones.** Use **Open a tab for a table** and **Add items** to order for them. Guests can scan the table QR and enter the tab code to see and pay the bill.
- **Paying.** Guests ask for the bill and pay in the app or browser by card, Paystack or transfer, and can add a tip of 5, 10 or 15%. Payment closes the tab and frees the table.
- **Bills paid another way.** If a bill was settled another way, **Close tab** ends it.

## For guests
1. Scan the QR on the table, enter your name and the number of people, and start ordering. No account is needed.
2. Friends at the table join with the 6-digit code shown on the first phone.
3. Order as many rounds as you like. The tab shows each item's status and the total so far.
4. At the end, choose a tip, enter your email and pay. An itemised receipt is emailed to you.

## Money
- Prices include the 4% service fee, as on the QR menu. The fee also applies to the tip.
- The venue receives the bill minus the fee, the same way as other guest payments.
- Stock is taken when an item is ordered. It is returned if staff remove the item or decline the tab.

## Deploy
1. Run `supabase db push` to apply migration `20261216100000_dine_in_tabs.sql`.
2. Run `supabase functions deploy business-storefront`, plus the Stripe and Paystack webhook functions that use `guest-fulfillment`.
3. Publish the web build: `/t/<table>` and `/kitchen` are new pages.
4. Build the app.
