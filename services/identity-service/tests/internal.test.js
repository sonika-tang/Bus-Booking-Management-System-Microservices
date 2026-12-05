'use strict';

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));
jest.mock('../src/models/user.model');

const request = require('supertest');
const app = require('../src/app');
const userModel = require('../src/models/user.model');

// A version-1 UUID: every service accepts any UUID version
const USER_ID = '6e8f2a10-4b7c-11ef-9f3a-2c5b8d7e1a01';
const row = {
  user_id: USER_ID,
  full_name: 'Sok Dara',
  email: 'dara@example.com',
  phone: '012345678',
  role: 'PASSENGER',
  created_at: new Date('2026-12-01T02:10:00Z'),
};
const internalKey = { 'X-Internal-Key': process.env.INTERNAL_API_KEY };
const url = (id) => `/internal/users/${id}`;

beforeEach(() => jest.resetAllMocks());

describe('GET /internal/users/:userId', () => {
  it('200: the User object Booking copies fullName and phone from', async () => {
    userModel.findById.mockResolvedValue(row);

    const res = await request(app).get(url(USER_ID)).set(internalKey);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      userId: USER_ID,
      fullName: 'Sok Dara',
      email: 'dara@example.com',
      phone: '012345678',
      role: 'PASSENGER',
      createdAt: '2026-12-01T02:10:00Z',
    });
  });

  it('403 FORBIDDEN without the internal key or with a wrong one', async () => {
    expect((await request(app).get(url(USER_ID))).status).toBe(403);
    expect((await request(app).get(url(USER_ID)).set('X-Internal-Key', 'wrong')).status).toBe(403);
    expect(userModel.findById).not.toHaveBeenCalled();
  });

  it('404 for an unknown user, with a message Booking reads as "Passenger not found"', async () => {
    userModel.findById.mockResolvedValue(null);

    const res = await request(app).get(url(USER_ID)).set(internalKey);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    // Booking treats "No route for ..." as a missing endpoint (503), so this must differ.
    expect(res.body.error.message).not.toMatch(/^No route for /);
  });

  it('404 for a malformed ID, without querying the database', async () => {
    const res = await request(app).get(url('not-a-uuid')).set(internalKey);

    expect(res.status).toBe(404);
    expect(userModel.findById).not.toHaveBeenCalled();
  });
});
