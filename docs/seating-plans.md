# Seating plans for stadiums, halls and theatres

## Adding a plan (organisers and venues)
1. Profile → **Seating plans (stadiums, halls)**, or an event page → **Seating & sections** → **Upload a seating plan**.
2. Choose or take a picture of the plan: an official seat map, a ticketing screenshot, or a photo.
3. The app reads the picture and fills in:
   - the venue's name, address, city and country;
   - a name for the layout;
   - every section, either numbered seats (rows × seats) or standing (with a capacity).

   If other organisers have already published a plan for the same venue, the app shows it so you can use that one instead.
4. Check the details, then save. The plan is saved as a draft that only you can see. In the draft you can:
   - drag sections into place;
   - change rows, seats per row and row labels (A, B, C or 1, 2, 3);
   - remove seats that don't exist, such as aisles or pillars;
   - add or delete sections.
5. **Publish for all organisers.** A published plan can't be changed, because events rely on its seats. Anyone can use **Copy and adapt** to make an editable copy.

## Using a plan for an event
On the event page, the organiser opens **Seating & sections**:
1. The app suggests plans that match the event's venue and city. You can also search for others.
2. Pick a plan, set a price for each section, and switch off any section you don't want to sell.
3. Save. Each section is sold as a ticket, with its stock equal to its number of seats or places.

After seats have been sold, the event keeps its plan. You can still change prices and stop or restart sales for each section.

## Buying
On the event's ticket page, buyers:
1. Tap a section on the plan.
2. Pick their seats, or the number of places in a standing area.
3. Pay.

How seats are handled:
- Seats someone else holds or has bought show as taken.
- If two people choose the same seat, the second checkout is refused and the seat is shown in red.
- Each ticket's QR code shows the seat ("VIP · Row B · Seat 4").
- Tickets for a seated section bought without choosing a seat, from the in-app cart or an older app, get the best available seat.
- Seats come free again if checkout fails or expires, or the order is refunded.

## Deploy
1. Run `supabase db push` to apply migration `20261214100000_seating_maps.sql`, which creates the `seating-maps` picture bucket.
2. Run `supabase functions deploy seating-map-import` and `supabase functions deploy guest-event`.
   - These use `ANTHROPIC_API_KEY`.
   - Set `SEATING_PLAN_MODEL` only if you want a different model.
3. Build the app.
