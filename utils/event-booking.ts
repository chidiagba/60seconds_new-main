/** Start times use a half-hour grid; occupancy defaults to two hours. */
export const EVENT_TABLE_SLOT_MINUTES = 30;
export const EVENT_TABLE_DEFAULT_DURATION_MINUTES = 120;
export type BookingEvent = { start_date: string; end_date?: string | null; timezone?: string };
export function eventBookingBounds(event: BookingEvent) {
  const start = new Date(event.start_date);
  return { start, end: event.end_date ? new Date(event.end_date) : new Date(start.getTime() + 6 * 3600000) };
}
export function eventCalendarDay(instant: Date, timezone = 'UTC'): Date {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(instant);
  const number = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return new Date(number('year'), number('month') - 1, number('day'));
}
export function eventTableSlots(event: BookingEvent, day: Date, now = new Date(), durationMinutes = EVENT_TABLE_DEFAULT_DURATION_MINUTES) {
  const { start, end } = eventBookingBounds(event);
  const timezone = event.timezone || 'UTC';
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const slots: Date[] = [];
  // Walk real instants, including both occurrences of a repeated DST hour. A broad
  // UTC window covers all IANA offsets, including quarter-hour offsets.
  const midnight = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  const earliest = Math.max(midnight - 14 * 3600000, start.getTime(), now.getTime() + 1);
  const latest = Math.min(midnight + 38 * 3600000, end.getTime() - durationMinutes * 60000);
  if (!Number.isFinite(earliest) || !Number.isFinite(latest) || durationMinutes <= 0) return slots;
  for (let instant = Math.ceil(earliest / 900000) * 900000; instant <= latest; instant += 900000) {
    const parts = formatter.formatToParts(instant);
    const number = (type: string) => Number(parts.find(part => part.type === type)?.value);
    if (number('year') === day.getFullYear() && number('month') === day.getMonth() + 1 && number('day') === day.getDate() && number('minute') % 30 === 0) slots.push(new Date(instant));
  }
  return slots;
}
export function eventSlotLabel(slot: Date, timezone = 'UTC') {
  return slot.toLocaleTimeString(undefined, { timeZone: timezone, hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
}
