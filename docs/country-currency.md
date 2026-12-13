# Business currency follows the country chosen at sign-up

Every business offer uses the currency of the country chosen at sign-up. That covers permanent menu items, menu photo imports, the QR page, events and tickets, venue tables and vouchers. Examples: Nigeria → NGN, Ghana → GHS, Côte d'Ivoire → XOF, Switzerland → CHF.

## Why it used to show USD

- The app only knew 50 countries and fell back to USD for the rest. The signup server only knew Nigeria.
- The database filled in USD for any profile, product, event or voucher saved without a currency.

## What changed

- **One complete list.** `utils/country-currency.ts` and `public.currency_for_country()` now share one list of every country, and a test checks that the two match. Where the US dollar is legal tender (Ecuador, Panama, El Salvador, Zimbabwe…) the currency is USD.
- **Sign-up.** The signup function takes the currency from the country, even when an older app sends USD.
- **Saving without a currency.** A menu item, event, table or voucher saved without a currency gets the business's currency. Event tickets get the event's currency. A currency the business picks on purpose is kept.
- **Existing accounts.** Migration `20261215110000_country_currency.sql` moves accounts still on the USD default to their country's currency. This includes their wallet, menu items, events and tables that nothing has been paid for yet, and unused vouchers.
  - An account is moved only if its wallet holds no USD money or history and it has no paid or in-progress USD orders.
  - Otherwise nothing is changed, so payouts keep working, and the account is listed for you to decide.

## After deploying

Check which accounts were moved and which need a decision:

```sql
select business_name, country_code, from_currency, to_currency, outcome, details
from public.currency_fix_report order by outcome, business_name;
```

For an account marked "needs review", the wallet already holds USD money. Talk to the business before switching it, for example after their next payout.
