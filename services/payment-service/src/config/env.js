'use strict';
// Shared: identical in every service (CI-checked).
// Reads environment variables. A missing or invalid value stops the service at startup.

const isBlank = (value) => value === undefined || value.trim() === '';

function required(name) {
  const value = process.env[name];
  if (isBlank(value)) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function optional(name, fallback) {
  const value = process.env[name];
  return isBlank(value) ? fallback : value;
}

function integer(name, fallback) {
  const raw = process.env[name];
  if (isBlank(raw)) {
    if (fallback === undefined) throw new Error(`Missing required environment variable: ${name}`);
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`Environment variable ${name} must be a whole number, got "${raw}"`);
  return value;
}

module.exports = { required, optional, integer };
