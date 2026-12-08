'use strict';

const { Router } = require('express');
const booking = require('../controllers/booking.controller');
const internalAuth = require('../middleware/internalAuth');

const router = Router();

// Called by Payment. Never routed by the gateway.
router.get('/internal/bookings/:bookingId', internalAuth, booking.getInternalBooking);
router.post('/internal/bookings/:bookingId/payment-result', internalAuth, booking.recordPaymentResult);

module.exports = router;
