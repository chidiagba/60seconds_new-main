# Floor plans and table availability

Profile → **Manage tables & availability** opens the floor plan. It has three tabs.

## Layout
- **Drag** any table or landmark to move it. Each move is saved when you let go.
- **Tap a table** for quick actions:
  - edit its details and photos;
  - duplicate it;
  - change its colour (18 colours) or shape (square, round, long, booth);
  - hide it from guests or show it again;
  - move it to another floor.
- **+ Table** adds a table in a free spot. It copies the price, size and booking length of your latest priced table. If no table has a price yet, it opens the full editor instead.
- **From a picture**: choose or take a photo of your layout. This can be a floor-plan drawing, a sketch, a screenshot of another booking system, or a photo of the room.
  - The app reads the tables and landmarks in it and shows them dashed on the plan.
  - Tap **Add N tables** to keep them.
  - The picture stays behind the plan as a guide. Make it fainter or stronger, or remove it, under **⋯ Floors**.
- **Tap a landmark** to rename it, make it bigger or smaller, or remove it.
- Add landmarks (bar, DJ, dance floor, stage, entrance, stairs, WC, cloakroom, label) from **⋯ Floors**.

## Floors and buildings
- **⋯ Floors** adds a floor, adds a building, renames a floor, or deletes an empty floor.
- Guests see a tab for each floor that has bookable tables.

## Availability
1. Pick the first night and the number of nights.
2. Tap a table to close or open it for those nights. **Close whole floor** and **Open whole floor** change every table at once.

How closing works:
- Closed tables can't be booked for bookings that start on those nights.
- A table that already has a booking stays open and shows as **Booked**.
- Bookings you already have are never cancelled by closing a table.

## List
Every table on the floor, with its **Bookable** switch.

## Deploy
1. Run `supabase db push` to apply migration `20261213100000_floor_plans.sql`. Each venue's current layout becomes its "Main floor".
2. Run `supabase functions deploy floor-plan-import`.
   - It uses `ANTHROPIC_API_KEY`, the key already set for video moderation.
   - Set `FLOOR_PLAN_MODEL` only if you want a different model.
3. Build the app.
   - Older app versions keep working and see one floor.
