'use strict';

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));
jest.mock('../src/models/user.model');

const bcrypt = require('bcryptjs');
const userModel = require('../src/models/user.model');
const { seedAdmin } = require('../src/services/auth.service');

const duplicate = () => Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });

beforeEach(() => jest.resetAllMocks());

describe('seedAdmin', () => {
  it('creates the ADMIN from ADMIN_EMAIL / ADMIN_PASSWORD when it does not exist', async () => {
    userModel.findByEmail.mockResolvedValue(null);
    userModel.create.mockResolvedValue();

    await expect(seedAdmin()).resolves.toBe(true);

    const saved = userModel.create.mock.calls[0][0];
    expect(saved).toMatchObject({
      email: process.env.ADMIN_EMAIL,
      role: 'ADMIN',
      fullName: 'System Administrator',
      phone: '000000000',
    });
    expect(await bcrypt.compare(process.env.ADMIN_PASSWORD, saved.passwordHash)).toBe(true);
  });

  it('does nothing when the admin already exists', async () => {
    userModel.findByEmail.mockResolvedValue({ user_id: 'x', role: 'ADMIN' });

    await expect(seedAdmin()).resolves.toBe(false);
    expect(userModel.create).not.toHaveBeenCalled();
  });

  it('treats a duplicate insert as already seeded (another instance won the race)', async () => {
    userModel.findByEmail.mockResolvedValue(null);
    userModel.create.mockRejectedValue(duplicate());

    await expect(seedAdmin()).resolves.toBe(false);
  });

  it('passes on any other database error', async () => {
    userModel.findByEmail.mockRejectedValue(Object.assign(new Error('down'), { code: 'ECONNREFUSED' }));

    await expect(seedAdmin()).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});
