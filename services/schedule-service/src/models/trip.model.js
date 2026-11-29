'use strict';

const { pool } = require('../config/db');

const TRIP_SELECT = `
  SELECT t.trip_id, t.status, t.departure_time, t.arrival_time, t.fare,
         r.route_id, r.origin, r.destination,
         b.bus_id, b.name AS bus_name, b.plate_number, b.seat_capacity
  FROM trips t
  JOIN routes r ON r.route_id = t.route_id
  JOIN buses b ON b.bus_id = t.bus_id`;

async function findById(tripId) {
  const [rows] = await pool.query(`${TRIP_SELECT} WHERE t.trip_id = ?`, [tripId]);
  return rows[0] || null;
}

async function searchScheduled({ origin, destination, from, to, now }) {
  const [rows] = await pool.query(
    `${TRIP_SELECT}
     WHERE r.origin = ? AND r.destination = ?
       AND t.status = 'SCHEDULED'
       AND t.departure_time >= ? AND t.departure_time < ?
       AND t.departure_time > ?
     ORDER BY t.departure_time`,
    [origin, destination, from, to, now],
  );
  return rows;
}

module.exports = { findById, searchScheduled };
