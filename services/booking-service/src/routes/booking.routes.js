'use strict';

const { Router } = require('express');
const booking = require('../controllers/booking.controller');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');

const router = Router();

router.get('/api/bookings/trips/:tripId/availability', booking.getAvailability);
router.get('/api/bookings/trips/:tripId', authenticate, requireRole(ROLES.ADMIN), booking.listTripBookings);
router.get('/api/bookings', authenticate, requireRole(ROLES.PASSENGER), booking.listMyBookings);
router.post('/api/bookings', authenticate, requireRole(ROLES.PASSENGER), booking.createBooking);
router.get('/api/bookings/:bookingId', authenticate, booking.getBooking);
router.patch('/api/bookings/:bookingId/cancel', authenticate, booking.cancelBooking);

module.exports = router;
