'use strict';

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));
jest.mock('../src/models/user.model');

const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const userModel = require('../src/models/user.model');

const USER_ID = '3f6c2a9e-8b41-4d2a-9c11-2e5f7a0b6d13';
const PASSWORD = 'correct-password';
const row = {
  user_id: USER_ID,
  full_name: 'Sok Dara',
  email: 'dara@example.com',
  phone: '012345678',
  role: 'PASSENGER',
  created_at: new Date('2026-12-01T02:10:00Z'),
};
const user = {
  userId: USER_ID,
  fullName: 'Sok Dara',
  email: 'dara@example.com',
  phone: '012345678',
  role: 'PASSENGER',
  createdAt: '2026-12-01T02:10:00Z',
};
const validBody = { fullName: 'Sok Dara', email: 'dara@example.com', phone: '012345678', password: PASSWORD };

beforeEach(() => jest.resetAllMocks());

describe('POST /api/auth/register', () => {
  const url = '/api/auth/register';

  it('201: creates a PASSENGER, stores only a bcrypt hash and returns the User', async () => {
    userModel.create.mockResolvedValue();
    userModel.findById.mockResolvedValue(row);

    const res = await request(app).post(url).send(validBody);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ data: user });
    const saved = userModel.create.mock.calls[0][0];
    expect(saved).toMatchObject({ fullName: 'Sok Dara', email: 'dara@example.com', phone: '012345678' });
    expect(saved.role).toBe('PASSENGER');
    expect(saved.passwordHash).not.toBe(PASSWORD);
    expect(await bcrypt.compare(PASSWORD, saved.passwordHash)).toBe(true);
  });

  it('a client cannot register as ADMIN: the role in the body is ignored', async () => {
    userModel.create.mockResolvedValue();
    userModel.findById.mockResolvedValue(row);

    await request(app)
      .post(url)
      .send({ ...validBody, role: 'ADMIN' });

    expect(userModel.create.mock.calls[0][0].role).toBe('PASSENGER');
  });

  it('trims the input and stores the email lowercase', async () => {
    userModel.create.mockResolvedValue();
    userModel.findById.mockResolvedValue(row);

    await request(app)
      .post(url)
      .send({ fullName: '  Sok Dara ', email: ' Dara@Example.COM ', phone: ' 012345678 ', password: PASSWORD });

    expect(userModel.create.mock.calls[0][0]).toMatchObject({
      fullName: 'Sok Dara',
      email: 'dara@example.com',
      phone: '012345678',
    });
  });

  it.each([
    ['+855 12 345 678', '85512345678'],
    ['012 345 678', '012345678'],
    ['12345678', '12345678'], // 8 digits: the minimum
    ['+123 456 789 012 345', '123456789012345'], // 15 digits: the maximum
  ])('accepts phone %p and stores it as %p', async (phone, stored) => {
    userModel.create.mockResolvedValue();
    userModel.findById.mockResolvedValue(row);

    const res = await request(app)
      .post(url)
      .send({ ...validBody, phone });

    expect(res.status).toBe(201);
    expect(userModel.create.mock.calls[0][0].phone).toBe(stored);
  });

  it('keeps accents in the email: josé@x.com is not turned into jose@x.com', async () => {
    userModel.create.mockResolvedValue();
    userModel.findById.mockResolvedValue(row);

    await request(app)
      .post(url)
      .send({ ...validBody, email: 'JOSÉ@Example.com' });

    expect(userModel.create.mock.calls[0][0].email).toBe('josé@example.com');
  });

  it('never returns the password or its hash', async () => {
    userModel.create.mockResolvedValue();
    userModel.findById.mockResolvedValue(row);

    const res = await request(app).post(url).send(validBody);

    expect(res.text).not.toMatch(/password/i);
    expect(res.text).not.toContain('$2');
  });

  it('400: an empty body lists every field', async () => {
    const res = await request(app).post(url).send({});

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.error.details).sort()).toEqual(['email', 'fullName', 'password', 'phone']);
    expect(userModel.create).not.toHaveBeenCalled();
  });

  it('400: no body at all', async () => {
    const res = await request(app).post(url);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['short password', { password: 'short' }, 'password'],
    ['password over 72 bytes', { password: 'a'.repeat(73) }, 'password'],
    ['bad email', { email: 'not-an-email' }, 'email'],
    ['letters in phone', { phone: '012-ABC' }, 'phone'],
    ['dashes in phone', { phone: '012-345-678' }, 'phone'],
    ['phone of 7 digits', { phone: '0123456' }, 'phone'],
    ['phone of 16 digits', { phone: '+855 1234 5678 90123' }, 'phone'],
    ['phone with only + and spaces', { phone: '+ ' }, 'phone'],
    ['name over 255 characters', { fullName: 'a'.repeat(256) }, 'fullName'],
    ['non-string email', { email: 123 }, 'email'],
    ['blank name', { fullName: '   ' }, 'fullName'],
  ])('400: %s', async (_label, change, field) => {
    const res = await request(app)
      .post(url)
      .send({ ...validBody, ...change });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.error.details)).toEqual([field]);
  });

  it('409 EMAIL_TAKEN when the email already exists', async () => {
    userModel.create.mockRejectedValue(Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' }));

    const res = await request(app).post(url).send(validBody);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  // ADMIN_EMAIL is 'admin@test.local' in tests/setup-env.js.
  it.each([['admin@test.local'], [' Admin@Test.LOCAL ']])(
    '409 EMAIL_TAKEN for the admin email (%p), without touching the database',
    async (email) => {
      const res = await request(app)
        .post(url)
        .send({ ...validBody, email });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_TAKEN');
      expect(res.body.error.message).toBe('This email is already registered.');
      expect(userModel.create).not.toHaveBeenCalled();
    },
  );

  it('500 INTERNAL_ERROR for an unexpected database error, without details', async () => {
    userModel.create.mockRejectedValue(
      Object.assign(new Error('Connection lost'), { code: 'PROTOCOL_CONNECTION_LOST' }),
    );

    const res = await request(app).post(url).send(validBody);

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.text).not.toContain('Connection lost');
  });
});

describe('POST /api/auth/login', () => {
  const url = '/api/auth/login';
  const rowWithHash = { ...row, password_hash: bcrypt.hashSync(PASSWORD, 4) };

  it('200: returns a Bearer token with sub and role, signed HS256, valid for 8 hours', async () => {
    userModel.findByEmailWithHash.mockResolvedValue(rowWithHash);

    const res = await request(app).post(url).send({ email: 'dara@example.com', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ tokenType: 'Bearer', expiresIn: 28800, user });
    const token = jwt.verify(res.body.data.accessToken, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    expect(token).toMatchObject({ sub: USER_ID, role: 'PASSENGER' });
    expect(token.exp - token.iat).toBe(28800);
    expect(res.text).not.toMatch(/password/i);
  });

  it('looks the email up in lowercase', async () => {
    userModel.findByEmailWithHash.mockResolvedValue(rowWithHash);

    await request(app).post(url).send({ email: ' DARA@example.com', password: PASSWORD });

    expect(userModel.findByEmailWithHash).toHaveBeenCalledWith('dara@example.com');
  });

  it('401 INVALID_CREDENTIALS: wrong password and unknown email give the same answer', async () => {
    userModel.findByEmailWithHash.mockResolvedValueOnce(rowWithHash).mockResolvedValueOnce(null);

    const wrongPassword = await request(app).post(url).send({ email: 'dara@example.com', password: 'wrong-password' });
    const unknownEmail = await request(app).post(url).send({ email: 'nobody@example.com', password: PASSWORD });

    for (const res of [wrongPassword, unknownEmail]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
  });

  it('400 VALIDATION_ERROR when the email or password is missing', async () => {
    const res = await request(app).post(url).send({ password: 123 });

    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.details).sort()).toEqual(['email', 'password']);
    expect(userModel.findByEmailWithHash).not.toHaveBeenCalled();
  });
});
