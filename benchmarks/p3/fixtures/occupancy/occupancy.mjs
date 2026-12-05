/** Accumulate occupied minutes during the given reporting window. */
export function occupiedMinutes(bookings, start, end) {
  const totals = new Map();
  for (const booking of bookings) {
    const minutes = Math.min(end, booking.end) - Math.max(start, booking.start);
    if (minutes > 0) totals.set(booking.station, (totals.get(booking.station) ?? 0) + minutes);
  }
  return totals;
}
