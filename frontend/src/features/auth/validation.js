const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_DIGITS = /^\d{8,15}$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD_BYTES = 72; // bcrypt ignores anything longer; Identity refuses it

const blank = (value) => typeof value !== 'string' || value.trim() === '';

export function normalisePhone(phone) {
  return phone.trim().replace(/[\s+]/g, '');
}

export function validateLogin({ email, password }) {
  const errors = {};
  if (blank(email)) errors.email = 'This field is required.';
  if (!password) errors.password = 'This field is required.';
  return errors;
}

export function validateRegistration({ fullName, email, phone, password, confirmPassword }) {
  const errors = {};
  if (blank(fullName)) errors.fullName = 'This field is required.';

  if (blank(email)) errors.email = 'This field is required.';
  else if (!EMAIL.test(email.trim())) errors.email = 'Enter a valid email address.';

  if (blank(phone)) errors.phone = 'This field is required.';
  else if (!PHONE_DIGITS.test(normalisePhone(phone))) errors.phone = 'Enter 8 to 15 digits. Spaces and + are allowed.';

  if (!password) errors.password = 'This field is required.';
  else if (password.length < MIN_PASSWORD) errors.password = 'Use at least 8 characters.';
  else if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES)
    errors.password = 'The password is too long.';

  if (password && confirmPassword !== password) errors.confirmPassword = 'The passwords do not match.';
  return errors;
}
