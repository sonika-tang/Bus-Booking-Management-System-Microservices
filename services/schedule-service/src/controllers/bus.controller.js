'use strict';

const AppError = require('../utils/AppError');
const busService = require('../services/bus.service');

const text = (value) => (typeof value === 'string' ? value.trim() : '');

async function createBus(req, res) {
  const body = req.body ?? {};
  const name = text(body.name);
  const plateNumber = text(body.plateNumber);
  const { seatCapacity } = body;

  const errors = {};
  if (!name || name.length > 100) errors.name = 'Required, up to 100 characters.';
  if (!plateNumber || plateNumber.length > 20) errors.plateNumber = 'Required, up to 20 characters.';
  if (!Number.isInteger(seatCapacity) || seatCapacity < 10 || seatCapacity > 60) {
    errors.seatCapacity = 'Must be a whole number from 10 to 60.';
  }
  if (Object.keys(errors).length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors);

  const bus = await busService.createBus({ name, plateNumber, seatCapacity });
  res.status(201).json({ data: bus });
}

async function listBuses(_req, res) {
  res.json({ data: await busService.listBuses() });
}

module.exports = { createBus, listBuses };
