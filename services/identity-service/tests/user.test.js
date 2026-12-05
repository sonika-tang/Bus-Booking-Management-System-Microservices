'use strict';

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));
jest.mock('../src/models/user.model');

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const userModel = require('../src/models/user.model');

const USER_ID = '3f6c2a9e-8b41-4d2a-9c11-2e5f7a0b6d13';
const row = {
  user_id: USER_ID,
  full_name: 'Sok Dara',
  email: 'dara@example.com',
  phone: '012345678',
  role: 'PASSENGER',
  created_at: new Date('2026-12-01T02:10:00.000Z'),
};
const user = {
  userId: USER_ID,
  fullName: 'Sok Dara',
  email: 'dara@example.com',
  phone: '012345678',
  role: 'PASSENGER',
  createdAt: '2026-12-01T02:10:00Z',
};
const bearer = (role, sub = USER_ID) => ({
  Authorization: `Bearer ${jwt.sign({ sub, role }, process.env.JWT_SECRET, { algorithm: 'HS256' })}`,
});

beforeEach(() => jest.resetAllMocks());

describe('GET /api/users/me', () => {
  it('200: the caller profile, looked up by the token sub', async () => {
    userModel.findById.mockResolvedValue(row);

    const res = await request(app).get('/api/users/me').set(bearer('PASSENGER'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: user });
    expect(userModel.findById).toHaveBeenCalledWith(USER_ID);
  });

  it('401 UNAUTHORIZED without a token', async () => {
    const res = await request(app).get('/api/users/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('404 NOT_FOUND when the token user no longer exists', async () => {
    userModel.findById.mockResolvedValue(null);

    const res = await request(app).get('/api/users/me').set(bearer('PASSENGER'));

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'User not found.' });
  });
});

describe('GET /api/users/:userId (ADMIN)', () => {
  it('200 for an admin', async () => {
    userModel.findById.mockResolvedValue(row);

    const res = await request(app).get(`/api/users/${USER_ID}`).set(bearer('ADMIN', 'admin-id'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: user });
  });

  it('403 FORBIDDEN for a passenger, 401 without a token', async () => {
    expect((await request(app).get(`/api/users/${USER_ID}`).set(bearer('PASSENGER'))).status).toBe(403);
    expect((await request(app).get(`/api/users/${USER_ID}`)).status).toBe(401);
    expect(userModel.findById).not.toHaveBeenCalled();
  });

  it('404 for an unknown or malformed ID', async () => {
    userModel.findById.mockResolvedValue(null);

    expect((await request(app).get(`/api/users/${USER_ID}`).set(bearer('ADMIN'))).status).toBe(404);
    expect((await request(app).get('/api/users/not-a-uuid').set(bearer('ADMIN'))).status).toBe(404);
  });
});
