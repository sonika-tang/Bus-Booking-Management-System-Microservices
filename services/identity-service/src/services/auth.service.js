'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const userModel = require('../models/user.model');
const { ROLES } = require('../middleware/auth');
const { toUser } = require('./user.service');

const BCRYPT_ROUNDS = 10;

// Checked when the email is unknown, so a failed login takes as long whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('no-such-user-timing-equaliser', BCRYPT_ROUNDS);

// The seeded admin has no name or phone in .env. Admins can't book (PASSENGER-only), so the phone never reaches a ticket.
const ADMIN_PROFILE = Object.freeze({ fullName: 'System Administrator', phone: '000000000' });

const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
const emailTaken = () => new AppError(409, 'EMAIL_TAKEN', 'This email is already registered.');
const isDuplicate = (err) => err.code === 'ER_DUP_ENTRY';
const adminEmail = () => config.adminEmail.trim().toLowerCase();

// Input is already validated and normalised (trimmed, email lowercase) by the controller.
async function registerUser({ fullName, email, phone, password }, requestId) {
  if (email === adminEmail()) {
    logger.warn({ requestId }, 'Registration with the admin email refused');
    throw emailTaken();
  }

  const userId = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  try {
    // Always PASSENGER: a client can never choose its role.
    await userModel.create({ userId, fullName, email, phone, passwordHash, role: ROLES.PASSENGER });
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    logger.warn({ requestId }, 'Email already registered');
    throw emailTaken();
  }

  logger.info({ requestId, userId }, 'User registered');
  // Read back, so createdAt is the value MySQL stored.
  return toUser(await userModel.findById(userId));
}

async function loginUser({ email, password }, requestId) {
  const row = await userModel.findByEmailWithHash(email);
  const passwordMatches = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !passwordMatches) {
    logger.warn({ requestId }, 'Login failed');
    throw invalidCredentials();
  }

  const accessToken = jwt.sign({ sub: row.user_id, role: row.role }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
  });
  // Lifetime in seconds, derived from JWT_EXPIRES_IN (8h -> 28800).
  const { iat, exp } = jwt.decode(accessToken);

  logger.info({ requestId, userId: row.user_id }, 'User logged in');
  return { accessToken, tokenType: 'Bearer', expiresIn: exp - iat, user: toUser(row) };
}

// Creates the admin from ADMIN_EMAIL / ADMIN_PASSWORD if that email isn't registered yet.
// Never updates an existing account. Returns true when it created the admin.
async function seedAdmin() {
  const email = adminEmail();
  const existing = await userModel.findByEmail(email);
  if (existing) {
    if (existing.role !== ROLES.ADMIN) logger.warn({ userId: existing.user_id }, 'Admin email belongs to a non-admin');
    return false;
  }

  const passwordHash = await bcrypt.hash(config.adminPassword, BCRYPT_ROUNDS);
  try {
    await userModel.create({ userId: crypto.randomUUID(), email, passwordHash, role: ROLES.ADMIN, ...ADMIN_PROFILE });
  } catch (err) {
    if (isDuplicate(err)) return false; // another instance seeded it first
    throw err;
  }
  return true;
}

module.exports = { registerUser, loginUser, seedAdmin, ADMIN_PROFILE };
