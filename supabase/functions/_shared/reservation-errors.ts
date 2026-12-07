/** Only deliberately raised business-rule errors may be returned to guests. */
export function reservationError(error: { code?: string; message?: string } | null | undefined): string {
  if (error?.code === 'P0001' && error.message && /^(Choose an available half-hour slot|Please update the app|Not enough seats available at |This table must be booked|Table unavailable|This event is no longer accepting bookings|Enter a valid email address|Invalid basket|Invalid seat count|Too many tables|Select tickets, products or table seats|Seat price is too low)/.test(error.message)) return error.message;
  return 'Request could not be completed. Please refresh availability and try again.';
}
