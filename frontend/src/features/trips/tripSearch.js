// Rules for the trip search form and its URL (/trips?origin=&destination=&date=), and the small
// display rules the Domnaer design derives from a trip. No React here, so each rule is unit tested.
import { isIsoDate } from '../../utils/format.js';

const SEARCH_FIELDS = ['origin', 'destination', 'date'];

/** The search in the URL as { origin, destination, date }; anything missing is ''. */
export function readSearch(searchParams) {
  return Object.fromEntries(SEARCH_FIELDS.map((field) => [field, searchParams.get(field)?.trim() ?? '']));
}

/** True once a search has been asked for (any search parameter in the URL). */
export function hasSearch(search) {
  return SEARCH_FIELDS.some((field) => search[field]);
}

/**
 * Field errors for a search, or {} when it can be sent. Mirrors the API (all three required, date is
 * YYYY-MM-DD) and adds what the API cannot know: different cities, and no date before today in
 * Phnom Penh (`today`, as YYYY-MM-DD).
 */
export function validateSearch({ origin, destination, date }, today) {
  const errors = {};
  if (!origin) errors.origin = 'Choose where you are leaving from.';
  if (!destination) errors.destination = 'Choose where you are going.';
  else if (origin && origin.toLowerCase() === destination.toLowerCase()) {
    errors.destination = 'Choose a destination different from the departure.';
  }
  if (!date) errors.date = 'Choose a travel date.';
  else if (!isIsoDate(date)) errors.date = 'Enter a valid date.';
  else if (date < today) errors.date = 'Choose today or a later date.';
  return errors;
}

/** Bus type shown with a trip (design rule: up to 20 seats is a minivan). */
export function busType(seatCapacity) {
  return seatCapacity <= 20 ? 'Minivan' : 'Large bus';
}

/** At or below this many free seats, "seats left" is shown in amber. */
export const FEW_SEATS_LEFT = 5;

/** "18 seats left", "1 seat left" or "Sold out", from Booking's count of available seats. */
export function seatsLeftLabel(count) {
  if (count === 0) return 'Sold out';
  return count === 1 ? '1 seat left' : `${count} seats left`;
}

/** A trip can be booked while it is SCHEDULED and has not left yet (Booking enforces the same). */
export function isBookable(trip, now = Date.now()) {
  return trip.status === 'SCHEDULED' && Date.parse(trip.departureTime) > now;
}
