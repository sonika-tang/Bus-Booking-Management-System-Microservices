'use strict';

const AppError = require('../utils/AppError');
const busRouteService = require('../services/busRoute.service');

const text = (value) => (typeof value === 'string' ? value.trim() : '');

async function createRoute(req, res) {
  const body = req.body ?? {};
  const origin = text(body.origin);
  const destination = text(body.destination);

  const errors = {};
  if (!origin || origin.length > 100) errors.origin = 'Required, up to 100 characters.';
  if (!destination || destination.length > 100) errors.destination = 'Required, up to 100 characters.';
  if (origin && destination && origin.toLowerCase() === destination.toLowerCase()) {
    errors.destination = 'Must be different from origin.';
  }
  if (Object.keys(errors).length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors);

  const route = await busRouteService.createRoute({ origin, destination });
  res.status(201).json({ data: route });
}

async function listRoutes(_req, res) {
  res.json({ data: await busRouteService.listRoutes() });
}

module.exports = { createRoute, listRoutes };
