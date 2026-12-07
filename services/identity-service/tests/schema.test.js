'use strict';
// Checks the identity_db schema file, so CI catches a changed column or key without a database.

const fs = require('node:fs');
const path = require('node:path');

const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'init', '001_init.sql'), 'utf8');
const usersTable = /CREATE TABLE users \(([\s\S]*?)\) ENGINE/.exec(sql)[1];
const lines = usersTable.split('\n').map((line) => line.trim().replace(/,$/, ''));
const column = (name) => lines.find((line) => line.startsWith(name + ' '));

describe('users table', () => {
  it('email is compared byte for byte (utf8mb4_bin), so accents make different emails', () => {
    expect(column('email')).toMatch(/^email\s+VARCHAR\(255\)\s+COLLATE utf8mb4_bin\s+NOT NULL$/);
  });

  it('email is still unique', () => {
    expect(lines).toContain('UNIQUE KEY uq_users_email (email)');
  });

  it.each([
    ['full_name', /^full_name\s+VARCHAR\(255\)\s+NOT NULL$/],
    ['phone', /^phone\s+VARCHAR\(32\)\s+NOT NULL$/],
  ])('%s fits what Booking copies', (name, definition) => {
    expect(column(name)).toMatch(definition);
  });
});
