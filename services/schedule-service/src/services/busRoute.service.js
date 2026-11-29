'use strict';

const { randomUUID } = require('node:crypto');
const AppError = require('../utils/AppError');
const busRouteModel = require('../models/busRoute.model');

function toRoute(row) {
  return { routeId: row.route_id, origin: row.origin, destination: row.destination };
}

async function createRoute({ origin, destination }) {
  const routeId = randomUUID();
  try {
    await busRouteModel.insert({ routeId, origin, destination });
  } catch (err) {
    // (origin, destination) is UNIQUE in the database.
    if (err.code === 'ER_DUP_ENTRY') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { route: 'This route already exists.' });
    }
    throw err;
  }
  return { routeId, origin, destination };
}

async function listRoutes() {
  const rows = await busRouteModel.findAll();
  return rows.map(toRoute);
}

module.exports = { createRoute, listRoutes, toRoute };
