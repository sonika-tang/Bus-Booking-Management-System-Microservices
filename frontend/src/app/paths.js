// Every URL the app links to, in one place. Features build links with these helpers, so a route
// can move without hunting through the screens.
const id = (value) => encodeURIComponent(value);

export const paths = {
  home: () => '/',
  login: () => '/login',
  register: () => '/register',

  /** Trip search. With { origin, destination, date } it opens those results (seat selection's "Back to results"). */
  tripSearch: ({ origin, destination, date } = {}) =>
    origin && destination && date ? `/trips?${new URLSearchParams({ origin, destination, date })}` : '/trips',
  /** Seat selection. `conflict` lists seats that were taken during checkout (SEAT_CONFLICT). */
  seatSelection: (tripId, { conflict } = {}) => {
    const query = conflict ? `?conflict=${conflict.join(',')}` : '';
    return `/trips/${id(tripId)}${query}`;
  },

  checkout: (tripId, seatNumbers) =>
    `/checkout?tripId=${id(tripId)}&seats=${seatNumbers.map((seat) => Number(seat)).join(',')}`,
  payment: (bookingId) => `/checkout/${id(bookingId)}/pay`,
  confirmation: (bookingId) => `/checkout/${id(bookingId)}/confirmed`,

  bookings: () => '/bookings',
  booking: (bookingId) => `/bookings/${id(bookingId)}`,

  admin: () => '/admin',
  adminBuses: () => '/admin/buses',
  adminRoutes: () => '/admin/routes',
  /** Admin trip list. With { date } (YYYY-MM-DD, Phnom Penh day) it opens that day. */
  adminTrips: ({ date } = {}) => (date ? `/admin/trips?${new URLSearchParams({ date })}` : '/admin/trips'),
  adminNewTrip: () => '/admin/trips/new',
  /** One trip with its bookings. */
  adminTripBookings: (tripId) => `/admin/trips/${id(tripId)}`,
  /** Bookings by trip: pick a day, then a trip. With { date, tripId } it opens that trip's bookings. */
  adminBookings: ({ date, tripId } = {}) => {
    // toString(), not URLSearchParams.size: size needs Safari 17 / Chrome 113.
    const query = new URLSearchParams(Object.entries({ date, tripId }).filter(([, value]) => value)).toString();
    return query ? `/admin/bookings?${query}` : '/admin/bookings';
  },
};
