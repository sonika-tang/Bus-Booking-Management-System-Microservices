'use strict';

const locationService = require('../services/location.service');

async function listLocations(_req, res) {
  res.json({ data: await locationService.listLocations() });
}

module.exports = { listLocations };
