/** Select the active booking records for a reporting snapshot. */
export function activeBookings(events) {
  return events.filter(event => !event.cancelled);
}
