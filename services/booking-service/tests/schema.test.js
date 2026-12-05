'use strict';
// Checks the booking_db schema file, so CI catches a removed index or column without a database.
// tests/mysql-integration.js checks the same definitions against a real MySQL.

const fs = require('node:fs');
const path = require('node:path');

const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'init', '002_bookings.sql'), 'utf8');
const bookingsTable = /CREATE TABLE IF NOT EXISTS bookings \(([\s\S]*?)\) ENGINE=InnoDB/.exec(sql)[1];
const lines = bookingsTable.split('\n').map((line) => line.trim().replace(/,$/, ''));

it.each([
  'KEY ix_bookings_user_created (user_id, created_at)',
  'KEY ix_bookings_trip (trip_id)',
  'KEY ix_bookings_status_hold (status, hold_expires_at)',
  'UNIQUE KEY uq_booking_payment (payment_id)',
  'UNIQUE KEY uq_booking_reference (booking_reference)',
])('bookings has %s', (definition) => {
  expect(lines).toContain(definition);
});

it('bookings has no two indexes on the same columns', () => {
  const columns = lines.filter((line) => /KEY /.test(line)).map((line) => /\(([^)]+)\)/.exec(line)[1]);
  expect(new Set(columns).size).toBe(columns.length);
});

it.each([
  'payment_id CHAR(36) NULL',
  'payment_reference VARCHAR(16) NULL',
  'paid_at DATETIME(3) NULL',
  'expired_at DATETIME(3) NULL',
])('bookings has the nullable column %s', (definition) => {
  expect(lines).toContain(definition);
});
