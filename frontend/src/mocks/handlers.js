import { delay, http, HttpResponse } from 'msw';
import { mockConfig, mockDb, saveMockDb } from './db.js';
import { createMockToken, readMockToken } from './token.js';
import { mockQrImage } from './qrImage.js';

// Mock backend for development and tests. Each handler follows docs/api-contract/*.md and the
// behaviour of the real services (status codes, error codes and messages, ownership rules).
// URLs use "*/" so they match whatever origin the app runs on.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\d{8,15}$/;
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

// ---------- responses ----------

const ok = (data, status = 200) => HttpResponse.json({ data }, { status });

function fail(status, code, message, details) {
  const error = { code, message, ...(details ? { details } : {}), requestId: crypto.randomUUID() };
  return HttpResponse.json({ error }, { status });
}

const invalid = (details) => fail(400, 'VALIDATION_ERROR', 'Invalid input.', details);
const notFound = (resource) => fail(404, 'NOT_FOUND', `${resource} not found.`);

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function reference(prefix, length) {
  const pick = () => REFERENCE_ALPHABET[Math.floor(Math.random() * REFERENCE_ALPHABET.length)];
  return prefix + Array.from({ length }, pick).join('');
}

const iso = (ms) => new Date(ms).toISOString();

// ---------- auth ----------

/** Wraps a resolver: 401 without a valid token, 403 for another role. Passes `auth` = { userId, role }. */
function withAuth(roles, resolver) {
  return async (info) => {
    if (mockConfig.delayMs) await delay(mockConfig.delayMs);
    const auth = readMockToken(info.request.headers.get('authorization'));
    if (!auth) return fail(401, 'UNAUTHORIZED', 'A valid login token is required.');
    if (roles && !roles.includes(auth.role)) return fail(403, 'FORBIDDEN', 'You do not have permission to do this.');
    expireHolds();
    const response = await resolver({ ...info, auth });
    saveMockDb();
    return response;
  };
}

function publicRoute(resolver) {
  return async (info) => {
    if (mockConfig.delayMs) await delay(mockConfig.delayMs);
    expireHolds();
    const response = await resolver(info);
    saveMockDb();
    return response;
  };
}

const toUser = ({ password: _password, ...user }) => user;

// ---------- booking rules ----------

// Booking's 30-second job: unpaid bookings past their hold become EXPIRED and free their seats.
function expireHolds(now = Date.now()) {
  for (const booking of mockDb().bookings) {
    if (booking.status === 'PENDING_PAYMENT' && Date.parse(booking.holdExpiresAt) <= now) booking.status = 'EXPIRED';
  }
}

function unavailableSeats(tripId, now = Date.now()) {
  const taken = new Set();
  for (const booking of mockDb().bookings) {
    if (booking.tripId !== tripId) continue;
    const held = booking.status === 'PENDING_PAYMENT' && Date.parse(booking.holdExpiresAt) > now;
    if (held || booking.status === 'CONFIRMED') booking.seatNumbers.forEach((seat) => taken.add(seat));
  }
  return taken;
}

// ---------- schedule (admin) rules: same checks as schedule-service ----------

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;
const MAX_FARE = 4294967295; // INT UNSIGNED

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// MySQL's utf8mb4_0900_ai_ci: case and accents are ignored ('Kampot' = 'kampöt').
const DIACRITICS = /\p{Diacritic}/gu;
const fold = (value) => value.normalize('NFD').replace(DIACRITICS, '').toLowerCase();
const sameText = (a, b) => fold(a) === fold(b);

function isValidDay(value) {
  const match = ISO_DAY.exec(value ?? '');
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Strict ISO 8601 with a timezone, cut to whole seconds; null otherwise (like schedule-service's parseIsoDateTime).
function parseIsoDateTime(value) {
  if (typeof value !== 'string') return null;
  const match = ISO_DATETIME.exec(value);
  if (!match) return null;
  const [, day, hour, minute, second = '00', offsetHour = '00', offsetMinute = '00'] = match;
  if (!isValidDay(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  if (Number(offsetHour) > 14 || Number(offsetMinute) > 59) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000) * 1000;
}

// Contract format: 2026-12-05T01:00:00Z (no milliseconds).
const isoUtc = (ms) => iso(ms).replace(/\.\d{3}Z$/, 'Z');

const byDeparture = (a, b) => Date.parse(a.departureTime) - Date.parse(b.departureTime);

// ---------- payment rules ----------

const publicPayment = ({ _userId, _mockPaid, ...payment }) => payment;

function findOwnedPayment(paymentId, auth) {
  const payment = mockDb().payments.find((item) => item.paymentId === paymentId);
  if (!payment || (payment._userId !== auth.userId && auth.role !== 'ADMIN')) return null;
  return payment;
}

// ---------- handlers ----------

export const handlers = [
  // Identity
  http.post(
    '*/api/auth/register',
    publicRoute(async ({ request }) => {
      const body = (await readBody(request)) ?? {};
      const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const phone = typeof body.phone === 'string' ? body.phone.trim().replace(/[\s+]/g, '') : '';
      const { password } = body;
      const errors = {};
      if (!fullName) errors.fullName = 'Required.';
      if (!email) errors.email = 'Required.';
      else if (!EMAIL.test(email)) errors.email = 'Must be a valid email address.';
      if (!phone) errors.phone = 'Required.';
      else if (!PHONE.test(phone)) errors.phone = 'Must be 8 to 15 digits. Spaces and + are allowed.';
      if (typeof password !== 'string' || !password) errors.password = 'Required.';
      else if (password.length < 8) errors.password = 'Must be at least 8 characters.';
      if (Object.keys(errors).length) return invalid(errors);

      const { users } = mockDb();
      if (users.some((user) => user.email === email)) {
        return fail(409, 'EMAIL_TAKEN', 'This email is already registered.');
      }
      const user = {
        userId: crypto.randomUUID(),
        fullName,
        email,
        phone,
        role: 'PASSENGER',
        createdAt: iso(Date.now()),
        password,
      };
      users.push(user);
      return ok(toUser(user), 201);
    }),
  ),

  http.post(
    '*/api/auth/login',
    publicRoute(async ({ request }) => {
      const body = (await readBody(request)) ?? {};
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const errors = {};
      if (!email) errors.email = 'Required.';
      if (typeof body.password !== 'string' || !body.password) errors.password = 'Required.';
      if (Object.keys(errors).length) return invalid(errors);

      const user = mockDb().users.find((item) => item.email === email);
      if (!user || user.password !== body.password) {
        return fail(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
      }
      const lifetimeSeconds = 8 * 60 * 60;
      const accessToken = createMockToken(user, { lifetimeSeconds });
      return ok({ accessToken, tokenType: 'Bearer', expiresIn: lifetimeSeconds, user: toUser(user) });
    }),
  ),

  http.get(
    '*/api/users/me',
    withAuth(null, ({ auth }) => {
      const user = mockDb().users.find((item) => item.userId === auth.userId);
      return user ? ok(toUser(user)) : notFound('User');
    }),
  ),

  // Schedule
  http.get(
    '*/api/schedule/locations',
    publicRoute(() => {
      // Like schedule-service: every city on a route (a new route's cities appear at once).
      const cities = new Set(mockDb().routes.flatMap((route) => [route.origin, route.destination]));
      return ok([...cities].sort());
    }),
  ),

  http.get(
    '*/api/schedule/trips/search',
    publicRoute(({ request }) => {
      const params = new URL(request.url).searchParams;
      const errors = {};
      for (const field of ['origin', 'destination', 'date'])
        if (!params.get(field)?.trim()) errors[field] = 'Required.';
      if (Object.keys(errors).length) return invalid(errors);
      const [origin, destination, date] = ['origin', 'destination', 'date'].map((field) => params.get(field).trim());
      const dayStart = Date.parse(`${date}T00:00:00+07:00`);
      if (Number.isNaN(dayStart)) return invalid({ date: 'Must be a date in YYYY-MM-DD format.' });
      const now = Date.now();
      const trips = mockDb()
        .trips.filter((trip) => {
          const departure = Date.parse(trip.departureTime);
          return (
            trip.status === 'SCHEDULED' &&
            trip.route.origin.toLowerCase() === origin.toLowerCase() &&
            trip.route.destination.toLowerCase() === destination.toLowerCase() &&
            departure >= dayStart &&
            departure < dayStart + 24 * 60 * 60 * 1000 &&
            departure > now
          );
        })
        .sort((a, b) => Date.parse(a.departureTime) - Date.parse(b.departureTime));
      return ok(trips);
    }),
  ),

  http.get(
    '*/api/schedule/trips/:tripId',
    publicRoute(({ params }) => {
      const trip = mockDb().trips.find((item) => item.tripId === params.tripId);
      return trip ? ok(trip) : notFound('Trip');
    }),
  ),

  // Schedule: admin
  http.get(
    '*/api/schedule/buses',
    withAuth(['ADMIN'], () => ok([...mockDb().buses].sort((a, b) => a.name.localeCompare(b.name)))),
  ),

  http.post(
    '*/api/schedule/buses',
    withAuth(['ADMIN'], async ({ request }) => {
      const body = (await readBody(request)) ?? {};
      const name = text(body.name);
      const plateNumber = text(body.plateNumber);
      const { seatCapacity } = body;
      const errors = {};
      if (!name || name.length > 100) errors.name = 'Required, up to 100 characters.';
      if (!plateNumber || plateNumber.length > 20) errors.plateNumber = 'Required, up to 20 characters.';
      if (!Number.isInteger(seatCapacity) || seatCapacity < 10 || seatCapacity > 60) {
        errors.seatCapacity = 'Must be a whole number from 10 to 60.';
      }
      if (Object.keys(errors).length) return invalid(errors);

      const { buses } = mockDb();
      if (buses.some((bus) => sameText(bus.plateNumber, plateNumber))) {
        return invalid({ plateNumber: 'Already in use.' });
      }
      const bus = { busId: crypto.randomUUID(), name, plateNumber, seatCapacity };
      buses.push(bus);
      return ok(bus, 201);
    }),
  ),

  http.get(
    '*/api/schedule/routes',
    withAuth(['ADMIN'], () =>
      ok(
        [...mockDb().routes].sort(
          (a, b) => a.origin.localeCompare(b.origin) || a.destination.localeCompare(b.destination),
        ),
      ),
    ),
  ),

  http.post(
    '*/api/schedule/routes',
    withAuth(['ADMIN'], async ({ request }) => {
      const body = (await readBody(request)) ?? {};
      const origin = text(body.origin);
      const destination = text(body.destination);
      const errors = {};
      if (!origin || origin.length > 100) errors.origin = 'Required, up to 100 characters.';
      if (!destination || destination.length > 100) errors.destination = 'Required, up to 100 characters.';
      if (origin && destination && origin.toLowerCase() === destination.toLowerCase()) {
        errors.destination = 'Must be different from origin.';
      }
      if (Object.keys(errors).length) return invalid(errors);
      // The database's CHECK (origin <> destination) also treats accents as equal.
      if (sameText(origin, destination)) return invalid({ destination: 'Origin and destination must be different.' });

      const { routes } = mockDb();
      if (routes.some((route) => sameText(route.origin, origin) && sameText(route.destination, destination))) {
        return invalid({ route: 'This route already exists.' });
      }
      const route = { routeId: crypto.randomUUID(), origin, destination };
      routes.push(route);
      return ok(route, 201);
    }),
  ),

  http.get(
    '*/api/schedule/trips',
    withAuth(['ADMIN'], ({ request }) => {
      const date = new URL(request.url).searchParams.get('date');
      if (!isValidDay(date)) return invalid({ date: 'Required, YYYY-MM-DD.' });
      const dayStart = Date.parse(`${date}T00:00:00+07:00`);
      const trips = mockDb().trips.filter((trip) => {
        const departure = Date.parse(trip.departureTime);
        return departure >= dayStart && departure < dayStart + DAY_MS;
      });
      return ok(trips.sort(byDeparture));
    }),
  ),

  http.post(
    '*/api/schedule/trips',
    withAuth(['ADMIN'], async ({ request }) => {
      const body = (await readBody(request)) ?? {};
      const errors = {};
      if (typeof body.busId !== 'string' || !UUID.test(body.busId)) errors.busId = 'Must be a valid ID.';
      if (typeof body.routeId !== 'string' || !UUID.test(body.routeId)) errors.routeId = 'Must be a valid ID.';

      const departure = parseIsoDateTime(body.departureTime);
      if (departure === null) {
        errors.departureTime = 'Required, ISO 8601 with a timezone, e.g. 2026-12-05T01:00:00Z.';
      } else if (departure <= Date.now()) errors.departureTime = 'Must be in the future.';

      let arrival = null;
      if (body.arrivalTime !== undefined && body.arrivalTime !== null) {
        arrival = parseIsoDateTime(body.arrivalTime);
        if (arrival === null) errors.arrivalTime = 'Must be ISO 8601 with a timezone.';
        else if (departure !== null && arrival <= departure) errors.arrivalTime = 'Must be after departureTime.';
      }
      if (!Number.isInteger(body.fare) || body.fare <= 0 || body.fare > MAX_FARE) {
        errors.fare = 'Must be a whole number of riel greater than 0.';
      }
      if (Object.keys(errors).length) return invalid(errors);

      const db = mockDb();
      const bus = db.buses.find((item) => item.busId === body.busId);
      const route = db.routes.find((item) => item.routeId === body.routeId);
      if (!bus) errors.busId = 'Bus not found.';
      if (!route) errors.routeId = 'Route not found.';
      if (Object.keys(errors).length) return invalid(errors);

      const trip = {
        tripId: crypto.randomUUID(),
        status: 'SCHEDULED',
        route: { ...route },
        bus: { ...bus },
        departureTime: isoUtc(departure),
        arrivalTime: arrival === null ? null : isoUtc(arrival),
        fare: body.fare,
        currency: 'KHR',
      };
      db.trips.push(trip);
      return ok(trip, 201);
    }),
  ),

  http.patch(
    '*/api/schedule/trips/:tripId/status',
    withAuth(['ADMIN'], async ({ params, request }) => {
      if (!UUID.test(params.tripId)) return notFound('Trip');
      const status = text(((await readBody(request)) ?? {}).status);
      if (!status) return invalid({ status: 'Required.' });
      const trip = mockDb().trips.find((item) => item.tripId === params.tripId);
      if (!trip) return notFound('Trip');
      // Contract: the only allowed change is SCHEDULED -> CANCELLED. Bookings on it stay as they are.
      if (status !== 'CANCELLED' || trip.status !== 'SCHEDULED') {
        return fail(409, 'INVALID_STATUS_CHANGE', `A ${trip.status} trip cannot be changed to ${status}.`);
      }
      trip.status = 'CANCELLED';
      return ok(trip);
    }),
  ),

  // Booking
  http.get(
    '*/api/bookings/trips/:tripId/availability',
    publicRoute(({ params }) => {
      if (!UUID.test(params.tripId)) return invalid({ tripId: 'Must be a UUID.' });
      const trip = mockDb().trips.find((item) => item.tripId === params.tripId);
      if (!trip) return notFound('Trip');
      const taken = unavailableSeats(trip.tripId);
      const seats = Array.from({ length: trip.bus.seatCapacity }, (_, index) => index + 1);
      return ok({
        tripId: trip.tripId,
        seatCapacity: trip.bus.seatCapacity,
        availableSeats: seats.filter((seat) => !taken.has(seat)),
        unavailableSeats: seats.filter((seat) => taken.has(seat)),
      });
    }),
  ),

  // Admin: every booking on a trip, any status. An unknown trip gives [] (like booking-service).
  http.get(
    '*/api/bookings/trips/:tripId',
    withAuth(['ADMIN'], ({ params }) => {
      if (!UUID.test(params.tripId)) return invalid({ tripId: 'Must be a UUID.' });
      const tripId = params.tripId.toLowerCase();
      const bookings = mockDb()
        .bookings.filter((booking) => booking.tripId === tripId)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return ok(bookings);
    }),
  ),

  http.post(
    '*/api/bookings',
    withAuth(['PASSENGER'], async ({ request, auth }) => {
      const { tripId, seatNumbers } = (await readBody(request)) ?? {};
      const errors = {};
      if (typeof tripId !== 'string' || !UUID.test(tripId)) errors.tripId = 'Must be a UUID.';
      if (
        !Array.isArray(seatNumbers) ||
        seatNumbers.length < 1 ||
        seatNumbers.length > mockConfig.maxSeats ||
        seatNumbers.some((seat) => !Number.isSafeInteger(seat) || seat < 1) ||
        new Set(seatNumbers).size !== seatNumbers.length
      ) {
        errors.seatNumbers = `Use 1 to ${mockConfig.maxSeats} unique positive seat numbers.`;
      }
      if (Object.keys(errors).length) return invalid(errors);

      const db = mockDb();
      const trip = db.trips.find((item) => item.tripId === tripId.toLowerCase());
      if (!trip) return notFound('Trip');
      const now = Date.now();
      if (trip.status !== 'SCHEDULED' || Date.parse(trip.departureTime) <= now) {
        return fail(409, 'TRIP_NOT_BOOKABLE', 'Trip is not open for booking.');
      }
      if (seatNumbers.some((seat) => seat > trip.bus.seatCapacity)) {
        return invalid({ seatNumbers: `Seats must be between 1 and ${trip.bus.seatCapacity}.` });
      }
      const taken = unavailableSeats(trip.tripId, now);
      const conflicts = seatNumbers.filter((seat) => taken.has(seat)).sort((a, b) => a - b);
      if (conflicts.length) {
        return fail(409, 'SEAT_CONFLICT', 'The seats could not be reserved.', { unavailableSeats: conflicts });
      }

      const passenger = db.users.find((user) => user.userId === auth.userId);
      if (!passenger) return notFound('Passenger');
      const booking = {
        bookingId: crypto.randomUUID(),
        bookingReference: reference('BK-', 6),
        userId: auth.userId,
        tripId: trip.tripId,
        tripSnapshot: {
          origin: trip.route.origin,
          destination: trip.route.destination,
          departureTime: trip.departureTime,
          busName: trip.bus.name,
        },
        seatNumbers: [...seatNumbers].sort((a, b) => a - b),
        passengerName: passenger.fullName,
        passengerPhone: passenger.phone,
        totalAmount: trip.fare * seatNumbers.length,
        currency: trip.currency,
        status: 'PENDING_PAYMENT',
        holdExpiresAt: iso(now + mockConfig.holdMs),
        createdAt: iso(now),
        confirmedAt: null,
        cancelledAt: null,
      };
      db.bookings.push(booking);
      return ok(booking, 201);
    }),
  ),

  http.get(
    '*/api/bookings',
    withAuth(['PASSENGER'], ({ auth }) => {
      const mine = mockDb()
        .bookings.filter((booking) => booking.userId === auth.userId)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return ok(mine);
    }),
  ),

  http.get(
    '*/api/bookings/:bookingId',
    withAuth(null, ({ params, auth }) => {
      if (!UUID.test(params.bookingId)) return invalid({ bookingId: 'Must be a UUID.' });
      const booking = mockDb().bookings.find((item) => item.bookingId === params.bookingId);
      if (!booking || (booking.userId !== auth.userId && auth.role !== 'ADMIN')) return notFound('Booking');
      return ok(booking);
    }),
  ),

  http.patch(
    '*/api/bookings/:bookingId/cancel',
    withAuth(null, ({ params, auth }) => {
      if (!UUID.test(params.bookingId)) return invalid({ bookingId: 'Must be a UUID.' });
      const booking = mockDb().bookings.find((item) => item.bookingId === params.bookingId);
      if (!booking || booking.userId !== auth.userId) return notFound('Booking');
      const now = Date.now();
      const activeHold = booking.status === 'PENDING_PAYMENT' && Date.parse(booking.holdExpiresAt) > now;
      const beforeCutoff =
        booking.status === 'CONFIRMED' &&
        Date.parse(booking.tripSnapshot.departureTime) - now >= mockConfig.cancelCutoffMs;
      if (!activeHold && !beforeCutoff) {
        return fail(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled.');
      }
      booking.status = 'CANCELLED';
      booking.cancelledAt = iso(now);
      return ok(booking);
    }),
  ),

  // Payment (provider MOCK)
  http.post(
    '*/api/payments',
    withAuth(['PASSENGER'], async ({ request, auth }) => {
      const { bookingId } = (await readBody(request)) ?? {};
      if (typeof bookingId !== 'string' || !UUID.test(bookingId)) return invalid({ bookingId: 'Must be a UUID.' });
      const db = mockDb();
      const booking = db.bookings.find((item) => item.bookingId === bookingId.toLowerCase());
      if (!booking || booking.userId !== auth.userId) return notFound('Booking');

      const now = Date.now();
      const payments = db.payments.filter((payment) => payment.bookingId === booking.bookingId);
      const notPayable = () => fail(409, 'BOOKING_NOT_PAYABLE', 'This booking cannot be paid.');
      if (payments.some((payment) => payment.status === 'PAID')) return notPayable();
      const holdExpiresAt = Date.parse(booking.holdExpiresAt);
      if (booking.status !== 'PENDING_PAYMENT' || holdExpiresAt <= now) return notPayable();

      const pending = payments.find((payment) => payment.status === 'PENDING' && Date.parse(payment.expiresAt) > now);
      if (pending) return ok(publicPayment(pending), 200);

      const paymentReference = reference('PAY-', 8);
      const qrString = `MOCK-KHQR|${paymentReference}|${booking.totalAmount}|${booking.currency}`;
      const payment = {
        paymentId: crypto.randomUUID(),
        paymentReference,
        bookingId: booking.bookingId,
        bookingReference: booking.bookingReference,
        amount: booking.totalAmount,
        currency: booking.currency,
        status: 'PENDING',
        provider: 'MOCK',
        qrString,
        qrImage: mockQrImage(qrString),
        expiresAt: iso(Math.min(holdExpiresAt, now + mockConfig.maxQrMs)),
        paidAt: null,
        createdAt: iso(now),
        _userId: auth.userId,
        _mockPaid: false,
      };
      db.payments.push(payment);
      return ok(publicPayment(payment), 201);
    }),
  ),

  http.get(
    '*/api/payments/:paymentId',
    withAuth(null, ({ params, auth }) => {
      const payment = findOwnedPayment(params.paymentId, auth);
      return payment ? ok(publicPayment(payment)) : notFound('Payment');
    }),
  ),

  http.post(
    '*/api/payments/:paymentId/check',
    withAuth(null, ({ params, auth }) => {
      const payment = findOwnedPayment(params.paymentId, auth);
      if (!payment || payment._userId !== auth.userId) return notFound('Payment');
      const booking = mockDb().bookings.find((item) => item.bookingId === payment.bookingId);
      const now = Date.now();

      if (payment.status === 'PENDING') {
        if (payment._mockPaid) {
          payment.status = 'PAID';
          payment.paidAt = iso(now);
          // Booking confirms only while the hold is still valid; a late payment leaves it as it is.
          if (booking.status === 'PENDING_PAYMENT' && Date.parse(booking.holdExpiresAt) > now) {
            booking.status = 'CONFIRMED';
            booking.confirmedAt = iso(now);
          }
        } else if (Date.parse(payment.expiresAt) <= now) {
          payment.status = 'EXPIRED';
        }
      }
      return ok({ ...publicPayment(payment), bookingStatus: booking.status });
    }),
  ),

  http.post(
    '*/api/payments/:paymentId/mock-pay',
    withAuth(null, ({ params, auth }) => {
      const payment = findOwnedPayment(params.paymentId, auth);
      if (!payment || payment._userId !== auth.userId) return notFound('Payment');
      if (payment.status !== 'PENDING' || Date.parse(payment.expiresAt) <= Date.now()) {
        return fail(409, 'BOOKING_NOT_PAYABLE', 'This payment can no longer be paid.');
      }
      payment._mockPaid = true;
      return ok(publicPayment(payment));
    }),
  ),
];
