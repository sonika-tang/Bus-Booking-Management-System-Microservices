'use strict';

const { Router } = require('express');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');
const tripController = require('../controllers/trip.controller');

const router = Router();
const adminOnly = [authenticate, requireRole(ROLES.ADMIN)];

//Public /search must come before /:tripId, or "search" is read as a trip ID.
router.get('/api/schedule/trips/search', tripController.searchTrips);
router.get('/api/schedule/trips/:tripId', tripController.getTrip);

// Admin
router.get('/api/schedule/trips', adminOnly, tripController.listTripsByDate);
router.post('/api/schedule/trips', adminOnly, tripController.createTrip);
router.patch('/api/schedule/trips/:tripId/status', adminOnly, tripController.changeTripStatus);

module.exports = router;
