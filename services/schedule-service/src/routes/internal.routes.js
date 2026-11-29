'use strict';

const { Router } = require('express');
const internalAuth = require('../middleware/internalAuth');
const tripController = require('../controllers/trip.controller');

const router = Router();

router.get('/internal/trips/:tripId', internalAuth, tripController.getTrip);

module.exports = router;
