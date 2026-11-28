'use strict';
// Shared: identical in every service (CI-checked).
// MySQL pool for THIS service's own database only. Other services' data comes from their APIs.

const mysql = require('mysql2/promise');
const config = require('./index');
const logger = require('../utils/logger');

const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  connectTimeout: 5000,
  timezone: 'Z', // DATETIME values are UTC
});

// Used by GET /health: true if the database answers within 2 seconds.
async function ping() {
  try {
    await pool.query({ sql: 'SELECT 1', timeout: 2000 });
    return true;
  } catch (err) {
    logger.warn({ errorCode: err.code, reason: err.message }, 'Database ping failed');
    return false;
  }
}

async function close() {
  await pool.end();
}

module.exports = { pool, ping, close };
