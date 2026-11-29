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

async function insert({ tripId, busId, routeId, departureTime, arrivalTime, fare }) {
  await pool.query(
    `INSERT INTO trips (trip_id, bus_id, route_id, departure_time, arrival_time, fare)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tripId, busId, routeId, departureTime, arrivalTime, fare],
  );
}

// Admin list: every status, past and future.
async function findByDepartureRange({ from, to }) {
  const [rows] = await pool.query(
    `${TRIP_SELECT} WHERE t.departure_time >= ? AND t.departure_time < ? ORDER BY t.departure_time`,
    [from, to],
  );
  return rows;
}

// Changes the status only if the trip is still SCHEDULED. Returns true if a row changed.
async function cancelScheduled(tripId) {
  const [result] = await pool.query(
    "UPDATE trips SET status = 'CANCELLED' WHERE trip_id = ? AND status = 'SCHEDULED'",
    [tripId],
  );
  return result.affectedRows === 1;
}

module.exports = { findById, searchScheduled, insert, findByDepartureRange, cancelScheduled };
