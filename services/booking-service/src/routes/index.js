'use strict';
// All booking-service routes. Add one file per resource and register it here, e.g.:
//   router.use(require('./booking.routes'));
// Use the full contract paths (/api/bookings/:bookingId): never mount a router under a prefix.

const { Router } = require('express');
const bookingRoutes = require('./booking.routes');
const internalRoutes = require('./internal.routes');

const router = Router();
router.use(bookingRoutes);
router.use(internalRoutes);

module.exports = router;
