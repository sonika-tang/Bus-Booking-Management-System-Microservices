'use strict';

const busRouteModel = require('../models/busRoute.model');

async function listLocations() {
  const rows = await busRouteModel.findCities();
  return rows.map((row) => row.city);
}

module.exports = { listLocations };
