import { MOCK_DEMO_TRIP_ID } from './demo.js';

// Sample data for the mock backend, shaped exactly like the API contract objects
// (User, Trip, Booking). Times are relative to `now`, so trips are always in the future.

export const MOCK_USERS = {
  passenger: {
    userId: '3f6c2a9e-8b41-4d2a-9c11-2e5f7a0b6d13',
    fullName: 'Sok Dara',
    email: 'dara@example.com',
    phone: '012345678',
    role: 'PASSENGER',
    password: 'password123',
  },
  otherPassenger: {
    userId: '5b1d7c3e-2f4a-4e6b-8c9d-0a1b2c3d4e5f',
    fullName: 'Chan Sophea',
    email: 'sophea@example.com',
    phone: '098765432',
    role: 'PASSENGER',
    password: 'password123',
  },
  admin: {
    userId: 'a7e3c1d9-6b2f-4a8e-9d0c-1f2e3d4c5b6a',
    fullName: 'System Administrator',
    email: 'admin@example.com',
    phone: '000000000',
    role: 'ADMIN',
    password: 'admin12345',
  },
};

export const MOCK_TRIP_IDS = {
  siemReap: MOCK_DEMO_TRIP_ID,
  coast: 'c4f5a6b7-8c9d-4e0f-a1b2-c3d4e5f6a7b8',
  departingSoon: 'e1a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c',
  cancelled: '7b9c0d1e-2f3a-4b5c-9d6e-7f8a9b0c1d2e',
};

export const MOCK_BOOKING_IDS = {
  confirmed: 'b1000000-0000-4000-8000-000000000001',
  confirmedSoon: 'b1000000-0000-4000-8000-000000000002',
  cancelled: 'b1000000-0000-4000-8000-000000000003',
  expired: 'b1000000-0000-4000-8000-000000000004',
  otherPassenger: 'b1000000-0000-4000-8000-000000000005',
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PHNOM_PENH_OFFSET = 7 * HOUR;

// A wall-clock time in Phnom Penh, `days` from today, as an ISO UTC string.
function phnomPenhTime(now, days, hour, minute = 0) {
  const local = new Date(now + PHNOM_PENH_OFFSET);
  const utc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, hour, minute);
  return new Date(utc - PHNOM_PENH_OFFSET).toISOString();
}

const iso = (ms) => new Date(ms).toISOString();

// Routes (admin: GET /api/schedule/routes). Every seeded trip uses one of these.
const ROUTES = {
  siemReap: { routeId: '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601', origin: 'Phnom Penh', destination: 'Siem Reap' },
  coast: { routeId: '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f603', origin: 'Phnom Penh', destination: 'Sihanoukville' },
  returnFromSiemReap: {
    routeId: '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f605',
    origin: 'Siem Reap',
    destination: 'Phnom Penh',
  },
  battambang: { routeId: '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f602', origin: 'Phnom Penh', destination: 'Battambang' },
};

function trip(tripId, { route, departureTime, hours, fare, bus, status = 'SCHEDULED' }) {
  return {
    tripId,
    status,
    route: { ...route },
    bus: { ...bus },
    departureTime,
    arrivalTime: iso(Date.parse(departureTime) + hours * HOUR),
    fare,
    currency: 'KHR',
  };
}

const BUSES = {
  express: {
    busId: '6e8f0a1b-2c3d-4e5f-8a9b-0c1d2e3f4a5b',
    name: 'Express 01',
    plateNumber: '2A-1234',
    seatCapacity: 40,
  },
  coastal: {
    busId: '9a0b1c2d-3e4f-4a5b-9c6d-7e8f9a0b1c2d',
    name: 'Coastal 02',
    plateNumber: '2B-5678',
    seatCapacity: 30,
  },
  night: {
    busId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
    name: 'Night Liner',
    plateNumber: '2C-9012',
    seatCapacity: 40,
  },
};

function booking(
  id,
  reference,
  user,
  tripObject,
  seatNumbers,
  status,
  { createdAt, holdExpiresAt, confirmedAt, cancelledAt },
) {
  return {
    bookingId: id,
    bookingReference: reference,
    userId: user.userId,
    tripId: tripObject.tripId,
    tripSnapshot: {
      origin: tripObject.route.origin,
      destination: tripObject.route.destination,
      departureTime: tripObject.departureTime,
      busName: tripObject.bus.name,
    },
    seatNumbers,
    passengerName: user.fullName,
    passengerPhone: user.phone,
    totalAmount: tripObject.fare * seatNumbers.length,
    currency: 'KHR',
    status,
    holdExpiresAt,
    createdAt,
    confirmedAt: confirmedAt ?? null,
    cancelledAt: cancelledAt ?? null,
  };
}

export function seedMockData(now = Date.now()) {
  const trips = [
    trip(MOCK_TRIP_IDS.siemReap, {
      route: ROUTES.siemReap,
      departureTime: phnomPenhTime(now, 1, 8),
      hours: 6,
      fare: 50000,
      bus: BUSES.express,
    }),
    trip(MOCK_TRIP_IDS.coast, {
      route: ROUTES.coast,
      departureTime: phnomPenhTime(now, 2, 7, 30),
      hours: 4,
      fare: 45000,
      bus: BUSES.coastal,
    }),
    // Leaves in 90 minutes: a confirmed booking on it is past the 2-hour cancellation cutoff.
    trip(MOCK_TRIP_IDS.departingSoon, {
      route: ROUTES.returnFromSiemReap,
      departureTime: iso(now + 1.5 * HOUR),
      hours: 6,
      fare: 50000,
      bus: BUSES.night,
    }),
    trip(MOCK_TRIP_IDS.cancelled, {
      route: ROUTES.battambang,
      departureTime: phnomPenhTime(now, 1, 9),
      hours: 5,
      fare: 40000,
      bus: BUSES.express,
      status: 'CANCELLED',
    }),
  ];
  const [siemReap, coast, departingSoon] = trips;
  const { passenger, otherPassenger } = MOCK_USERS;
  const yesterday = iso(now - DAY);

  const bookings = [
    booking(MOCK_BOOKING_IDS.otherPassenger, 'BK-4H7N2P', otherPassenger, siemReap, [1, 2, 3], 'CONFIRMED', {
      createdAt: yesterday,
      holdExpiresAt: iso(now - DAY + 5 * 60 * 1000),
      confirmedAt: yesterday,
    }),
    booking(MOCK_BOOKING_IDS.expired, 'BK-9KX3TM', passenger, siemReap, [21, 22], 'EXPIRED', {
      createdAt: iso(now - 2 * HOUR),
      holdExpiresAt: iso(now - 2 * HOUR + 5 * 60 * 1000),
    }),
    booking(MOCK_BOOKING_IDS.cancelled, 'BK-C6WQ8R', passenger, siemReap, [20], 'CANCELLED', {
      createdAt: iso(now - 3 * HOUR),
      holdExpiresAt: iso(now - 3 * HOUR + 5 * 60 * 1000),
      cancelledAt: iso(now - 3 * HOUR + 60 * 1000),
    }),
    booking(MOCK_BOOKING_IDS.confirmedSoon, 'BK-5ZP7VE', passenger, departingSoon, [10], 'CONFIRMED', {
      createdAt: iso(now - 20 * HOUR),
      holdExpiresAt: iso(now - 20 * HOUR + 5 * 60 * 1000),
      confirmedAt: iso(now - 20 * HOUR + 2 * 60 * 1000),
    }),
    booking(MOCK_BOOKING_IDS.confirmed, 'BK-7F3K9Q', passenger, coast, [5, 6], 'CONFIRMED', {
      createdAt: iso(now - DAY / 2),
      holdExpiresAt: iso(now - DAY / 2 + 5 * 60 * 1000),
      confirmedAt: iso(now - DAY / 2 + 2 * 60 * 1000),
    }),
  ];

  return {
    seededAt: now,
    users: Object.values(MOCK_USERS).map((user) => ({ ...user, createdAt: iso(now - 30 * DAY) })),
    buses: Object.values(BUSES).map((bus) => ({ ...bus })),
    routes: Object.values(ROUTES).map((route) => ({ ...route })),
    trips,
    bookings,
    payments: [],
  };
}

/** IDs of the seeded buses and routes (admin tests). */
export const MOCK_BUS_IDS = Object.fromEntries(Object.entries(BUSES).map(([key, bus]) => [key, bus.busId]));
export const MOCK_ROUTE_IDS = Object.fromEntries(Object.entries(ROUTES).map(([key, route]) => [key, route.routeId]));
