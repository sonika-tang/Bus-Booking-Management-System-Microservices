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
    // origin <> destination is checked in the database too, which also treats 'Kampot' and 'Kampöt' as equal.
    if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        destination: 'Origin and destination must be different.',
      });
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
