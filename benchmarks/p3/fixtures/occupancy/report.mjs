import {activeBookings} from "./bookings.mjs";
import {occupiedMinutes} from "./occupancy.mjs";

export function report(events, start, end) {
  return [...occupiedMinutes(activeBookings(events), start, end)]
    .sort(([a],[b]) => a.localeCompare(b))
    .map(([station, minutes]) => ({station, minutes}));
}
