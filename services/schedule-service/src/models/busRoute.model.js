'use strict';

const { pool } = require('../config/db');

async function findCities() {
  const [rows] = await pool.query(
    'SELECT origin AS city FROM routes UNION SELECT destination AS city FROM routes ORDER BY city',
  );
  return rows;
}

module.exports = { findCities };
