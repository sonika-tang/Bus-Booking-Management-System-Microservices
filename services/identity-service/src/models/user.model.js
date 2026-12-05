'use strict';

const { pool } = require('../config/db');

// Every query except the login lookup leaves password_hash out.
const PUBLIC_COLUMNS = 'user_id, full_name, email, phone, role, created_at';

async function findById(userId) {
  const [rows] = await pool.query(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE user_id = ?`, [userId]);
  return rows[0] || null;
}

async function findByEmail(email) {
  const [rows] = await pool.query(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE email = ?`, [email]);
  return rows[0] || null;
}

// Login only: the one query that reads the password hash.
async function findByEmailWithHash(email) {
  const [rows] = await pool.query(`SELECT ${PUBLIC_COLUMNS}, password_hash FROM users WHERE email = ?`, [email]);
  return rows[0] || null;
}

async function create({ userId, fullName, email, phone, passwordHash, role }) {
  await pool.query(
    'INSERT INTO users (user_id, full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)',
    [userId, fullName, email, phone, passwordHash, role],
  );
}

module.exports = { findById, findByEmail, findByEmailWithHash, create };
