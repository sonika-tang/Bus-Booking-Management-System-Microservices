// Every URL the app links to, in one place. Features build links with these helpers, so a route
// can move without hunting through the screens.
const id = (value) => encodeURIComponent(value);

export const paths = {
  home: () => '/',
  login: () => '/login',
  register: () => '/register',

  tripSearch: () => '/trips',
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
  adminTrips: () => '/admin/trips',
};
