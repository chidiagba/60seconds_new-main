# Push notifications

Every notification is written by the database into `push_outbox` when the event happens,
and `deliver-push` sends the queue to phones through Expo every minute.

## What is sent

| Who | When | Setting |
|---|---|---|
| Anyone | New follower | Followers and activity |
| Anyone | Like, comment, reply, or rating on their video; reply to their comment | Followers and activity |
| Anyone | Direct or group message (with a preview) | Messages |
| Business | Order paid: "Tickets sold", "Table booked" or "New sale", with buyer, items and amount | Sales and bookings |
| Business | New table reservation request | Sales and bookings |
| Buyer | Payment completed | Payments and reservations |
| Guest | Reservation confirmed, declined or cancelled | Payments and reservations |
| Ticket holder | Event date, time, venue, name or details changed (edits within 10 minutes are combined) | Events you have tickets for |
| Ticket holder | Event cancelled | Events you have tickets for |
| Ticket holder | New video added to the event (sent when moderation publishes it) | Events you have tickets for |
| Ticket holder | Organiser announcement | Events you have tickets for |

Nobody is notified about their own action. Repeats (a like removed and added again, the
same rating twice, a paid order saved again) are sent once. Times are shown in the
venue's local time, from the business profile's country.

People switch each group on or off in **Settings → Notifications** (`notification_preferences`).
On Android each group is also its own system channel.

Organisers post announcements on the event page, under the table manager; at most five an
hour, up to 500 characters. Only the organiser and ticket holders can read them.

## Deploy

1. `supabase db push` (migration `20261212100000_notifications.sql`). If the cron job
   `60seconds-checkout-push-delivery` exists, it is moved to every minute.
2. `supabase functions deploy deliver-push`. It needs `PUSH_WORKER_SECRET` (already set) and,
   if Expo push security is on, `EXPO_ACCESS_TOKEN`.
3. Check the schedule: `select jobname, schedule, active from cron.job;`
4. Build the app with EAS. Push needs the EAS `projectId` in `app.json`, an FCM key for
   Android and an APNs key for iOS uploaded to Expo (`eas credentials`). Expo Go cannot
   receive remote pushes on Android.

## Checking

- Queue: `select category, title, body, created_at, delivered_at, attempts from push_outbox order by created_at desc limit 50;`
- A job with `attempts` rising and no `delivered_at` is failing on Expo; it is retried for two days.
- Phones registered for a user: `select token, updated_at from push_devices where user_id = '…';`
