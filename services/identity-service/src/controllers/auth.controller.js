'use strict';

const AppError = require('../utils/AppError');
const authService = require('../services/auth.service');

// Limits: fullName matches what Booking accepts (255). Phone is at most 10 characters (Booking accepts up to 32).
// bcrypt ignores everything after 72 bytes, so longer passwords are refused instead of silently cut.
const MAX_TEXT = 255;
const MAX_PHONE = 10;
const MIN_PASSWORD = 8;
const MAX_PASSWORD_BYTES = 72;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9 ]*$/;

// A trimmed string, or undefined for anything that isn't a non-empty string.
function text(value) {
  if (typeof value !== 'string') return undefined;
  return value.trim() || undefined;
}

function validEmail(email) {
  return email.length <= MAX_TEXT && EMAIL_PATTERN.test(email);
}

function throwIfInvalid(errors) {
  if (Object.keys(errors).length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors);
}

async function register(req, res) {
  const body = req.body ?? {};
  const fullName = text(body.fullName);
  const email = text(body.email)?.toLowerCase();
  const phone = text(body.phone);
  const { password } = body; // never trimmed

  const errors = {};
  if (!fullName) errors.fullName = 'Required.';
  else if (fullName.length > MAX_TEXT) errors.fullName = `Must be at most ${MAX_TEXT} characters.`;

  if (!email) errors.email = 'Required.';
  else if (!validEmail(email)) errors.email = 'Must be a valid email address.';

  if (!phone) errors.phone = 'Required.';
  else if (phone.length > MAX_PHONE || !PHONE_PATTERN.test(phone)) {
    errors.phone = `Must be digits and spaces, optionally starting with +, at most ${MAX_PHONE} characters.`;
  }

  if (typeof password !== 'string' || password.length === 0) errors.password = 'Required.';
  else if (password.length < MIN_PASSWORD) errors.password = `Must be at least ${MIN_PASSWORD} characters.`;
  else if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    errors.password = `Must be at most ${MAX_PASSWORD_BYTES} bytes.`;
  }
  throwIfInvalid(errors);

  // Any "role" in the body is ignored: registration always creates a PASSENGER.
  const user = await authService.registerUser({ fullName, email, phone, password }, req.id);
  res.status(201).json({ data: user });
}

async function login(req, res) {
  const body = req.body ?? {};
  const email = text(body.email)?.toLowerCase();
  const { password } = body;

  // Only presence is checked here: a wrong or too-short password is simply INVALID_CREDENTIALS.
  const errors = {};
  if (!email) errors.email = 'Required.';
  if (typeof password !== 'string' || password.length === 0) errors.password = 'Required.';
  throwIfInvalid(errors);

  res.json({ data: await authService.loginUser({ email, password }, req.id) });
}

module.exports = { register, login };
