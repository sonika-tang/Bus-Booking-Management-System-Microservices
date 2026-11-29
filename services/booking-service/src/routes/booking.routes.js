'use strict';

const { Router } = require('express');
const booking = require('../controllers/booking.controller');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');

const router = Router();

router.get('/api/bookings/trips/:tripId/availability', booking.getAvailability);
router.post('/api/bookings', authenticate, requireRole(ROLES.PASSENGER), booking.createBooking);

module.exports = router;
