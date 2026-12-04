/** Event table reservations use half-hour slots, bounded by the event timestamps. */
export const EVENT_TABLE_SLOT_MINUTES = 30;
export function eventBookingBounds(event: { start_date: string; end_date?: string | null }) {
  const start = new Date(event.start_date);
  const end = new Date(event.end_date || event.start_date);
  // Date-only end dates include that entire calendar day.
  if (/^\d{4}-\d{2}-\d{2}$/.test(event.end_date || '')) end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}
export function eventTableSlots(event: { start_date: string; end_date?: string | null }, day: Date, now = new Date()) {
  const { start, end } = eventBookingBounds(event);
  const slots: Date[] = [];
  for (let minute = 0; minute < 24 * 60; minute += EVENT_TABLE_SLOT_MINUTES) {
    const slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);
    if (slot >= start && slot > now && slot.getTime() + EVENT_TABLE_SLOT_MINUTES * 60000 <= end.getTime()) slots.push(slot);
  }
  return slots;
}
