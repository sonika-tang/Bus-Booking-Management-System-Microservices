'use strict';

const { createServer } = require('node:http');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');

const JWT_SECRET = 'booking-local-test-secret';
const INTERNAL_KEY = 'booking-local-test-key';
const IDS = {
  passengerA: '3f6c2a9e-8b41-4d2a-9c11-2e5f7a0b6d13',
  passengerB: 'e7977460-416a-4443-8c16-8b0a4ce6c8d2',
  admin: 'ce14ac75-3f44-4232-8b9c-8e8ff847dd91',
  tripId: '8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20',
};

function auth(userId, role = 'PASSENGER') {
  return jwt.sign({ sub: userId, role }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '8h' });
}

function trip(tripId, hours = 24) {
  return {
    tripId,
    status: 'SCHEDULED',
    bus: { name: 'Express 01', seatCapacity: 40 },
    route: { origin: 'Phnom Penh', destination: 'Siem Reap' },
    departureTime: new Date(Date.now() + hours * 3_600_000).toISOString(),
    fare: 50_000,
    currency: 'KHR',
  };
}

async function listen(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

async function startDependencies({ port = 0, trips = new Map([[IDS.tripId, trip(IDS.tripId)]]) } = {}) {
  const calls = [];
  const users = new Map([
    [IDS.passengerA, { userId: IDS.passengerA, fullName: 'Demo Passenger A', phone: '010000001' }],
    [IDS.passengerB, { userId: IDS.passengerB, fullName: 'Demo Passenger B', phone: '010000002' }],
  ]);
  const failures = new Map();
  const server = createServer((req, res) => {
    const [, resource, id] = /^\/internal\/(users|trips)\/([^/]+)$/.exec(req.url) ?? [];
    const requestId = req.headers['x-request-id'];
    calls.push({ resource, id, requestId, key: req.headers['x-internal-key'] });
    if (requestId) res.setHeader('X-Request-Id', requestId);
    res.setHeader('Content-Type', 'application/json');
    const data = (resource === 'trips' ? trips : users).get(id);
    res.statusCode =
      req.headers['x-internal-key'] !== INTERNAL_KEY ? 403 : (failures.get(resource) ?? (data ? 200 : 404));
    const codes = { 403: 'FORBIDDEN', 404: 'NOT_FOUND', 503: 'DEPENDENCY_UNAVAILABLE' };
    res.end(
      JSON.stringify(
        res.statusCode === 200
          ? { data }
          : {
              error: { code: codes[res.statusCode], message: 'Test dependency response.', requestId },
            },
      ),
    );
  });
  return { url: await listen(server, port), server, calls, failures, users };
}

if (require.main === module) {
  startDependencies({ port: 33003 })
    .then(({ url }) => {
      process.stdout.write(
        JSON.stringify(
          {
            url,
            ...IDS,
            internalKey: INTERNAL_KEY,
            passengerToken: auth(IDS.passengerA),
            secondPassengerToken: auth(IDS.passengerB),
            adminToken: auth(IDS.admin, 'ADMIN'),
          },
          null,
          2,
        ) + '\n',
      );
    })
    .catch((error) => {
      process.stderr.write(error.stack + '\n');
      process.exitCode = 1;
    });
}

module.exports = { JWT_SECRET, INTERNAL_KEY, IDS, auth, listen, trip, startDependencies };
