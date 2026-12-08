'use strict';

const { pool } = require('../config/db');

async function insert({ busId, name, plateNumber, seatCapacity }) {
  await pool.query('INSERT INTO buses (bus_id, name, plate_number, seat_capacity) VALUES (?, ?, ?, ?)', [
    busId,
    name,
    plateNumber,
    seatCapacity,
  ]);
}

async function findById(busId) {
  const [rows] = await pool.query('SELECT * FROM buses WHERE bus_id = ?', [busId]);
  return rows[0] || null;
}

async function findAll() {
  const [rows] = await pool.query('SELECT * FROM buses ORDER BY name');
  return rows;
}

module.exports = { insert, findById, findAll };
