'use strict';

const { pool } = require('../config/db');

async function findCities() {
  const [rows] = await pool.query(
    'SELECT origin AS city FROM routes UNION SELECT destination AS city FROM routes ORDER BY city',
  );
  return rows;
}

async function insert({ routeId, origin, destination }) {
  await pool.query('INSERT INTO routes (route_id, origin, destination) VALUES (?, ?, ?)', [
    routeId,
    origin,
    destination,
  ]);
}

async function findById(routeId) {
  const [rows] = await pool.query('SELECT * FROM routes WHERE route_id = ?', [routeId]);
  return rows[0] || null;
}

async function findAll() {
  const [rows] = await pool.query('SELECT * FROM routes ORDER BY origin, destination');
  return rows;
}

module.exports = { findCities, insert, findById, findAll };
