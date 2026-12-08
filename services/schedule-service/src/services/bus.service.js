'use strict';

const { randomUUID } = require('node:crypto');
const AppError = require('../utils/AppError');
const busModel = require('../models/bus.model');

function toBus(row) {
  return { busId: row.bus_id, name: row.name, plateNumber: row.plate_number, seatCapacity: row.seat_capacity };
}

async function createBus({ name, plateNumber, seatCapacity }) {
  const busId = randomUUID();
  try {
    await busModel.insert({ busId, name, plateNumber, seatCapacity });
  } catch (err) {
    // plate_number is UNIQUE in the database: the only reliable duplicate check.
    if (err.code === 'ER_DUP_ENTRY') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { plateNumber: 'Already in use.' });
    }
    throw err;
  }
  return { busId, name, plateNumber, seatCapacity };
}

async function listBuses() {
  const rows = await busModel.findAll();
  return rows.map(toBus);
}

module.exports = { createBus, listBuses };
