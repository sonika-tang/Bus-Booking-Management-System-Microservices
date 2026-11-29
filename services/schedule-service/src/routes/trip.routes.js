'use strict';

const { Router } = require('express');
const tripController = require('../controllers/trip.controller');

const router = Router();

// /search must come before /:tripId, or "search" is read as a trip ID.
router.get('/api/schedule/trips/search', tripController.searchTrips);
router.get('/api/schedule/trips/:tripId', tripController.getTrip);

module.exports = router;
