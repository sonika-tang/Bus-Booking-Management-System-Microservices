import { phnomPenhInputToIso } from './adminTime.js';

// Client-side checks for the admin forms. They mirror schedule-service's rules so most mistakes are
// caught before a request; the server still checks everything and its messages are shown too.

export const SEAT_CAPACITY = { min: 10, max: 60 };
export const MAX_FARE = 4294967295; // INT UNSIGNED in schedule_db

const isWholeNumber = (value) => value !== '' && Number.isInteger(Number(value));

export function validateBus({ name, plateNumber, seatCapacity }) {
  const errors = {};
  if (!name.trim()) errors.name = 'Enter the bus name.';
  else if (name.trim().length > 100) errors.name = 'Use up to 100 characters.';
  if (!plateNumber.trim()) errors.plateNumber = 'Enter the plate number.';
  else if (plateNumber.trim().length > 20) errors.plateNumber = 'Use up to 20 characters.';
  const seats = Number(seatCapacity);
  if (!isWholeNumber(seatCapacity) || seats < SEAT_CAPACITY.min || seats > SEAT_CAPACITY.max) {
    errors.seatCapacity = `Enter a whole number from ${SEAT_CAPACITY.min} to ${SEAT_CAPACITY.max}.`;
  }
  return errors;
}

export function validateRoute({ origin, destination }) {
  const errors = {};
  if (!origin.trim()) errors.origin = 'Enter the departure city.';
  else if (origin.trim().length > 100) errors.origin = 'Use up to 100 characters.';
  if (!destination.trim()) errors.destination = 'Enter the arrival city.';
  else if (destination.trim().length > 100) errors.destination = 'Use up to 100 characters.';
  if (!errors.origin && !errors.destination && origin.trim().toLowerCase() === destination.trim().toLowerCase()) {
    errors.destination = 'Must be different from the departure city.';
  }
  return errors;
}

/** Trip form values: busId, routeId, departureTime and arrivalTime (datetime-local, Phnom Penh), fare. */
export function validateTrip({ busId, routeId, departureTime, arrivalTime, fare }, now = Date.now()) {
  const errors = {};
  if (!routeId) errors.routeId = 'Choose a route.';
  if (!busId) errors.busId = 'Choose a bus.';

  const departure = phnomPenhInputToIso(departureTime);
  if (!departure) errors.departureTime = 'Enter the departure date and time.';
  else if (Date.parse(departure) <= now) errors.departureTime = 'Must be in the future.';

  if (arrivalTime) {
    const arrival = phnomPenhInputToIso(arrivalTime);
    if (!arrival) errors.arrivalTime = 'Enter a complete date and time, or leave it empty.';
    else if (departure && Date.parse(arrival) <= Date.parse(departure)) errors.arrivalTime = 'Must be after departure.';
  }

  const amount = Number(fare);
  if (!isWholeNumber(fare) || amount <= 0 || amount > MAX_FARE) errors.fare = 'Enter a whole number of riel above 0.';
  return errors;
}
