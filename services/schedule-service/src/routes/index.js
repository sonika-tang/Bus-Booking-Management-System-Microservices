'use strict';
// All schedule-service routes. Add one file per resource and register it here, e.g.:
//   router.use(require('./trip.routes'));
// Use the full contract paths (/api/schedule/trips/:tripId): never mount a router under a prefix.

const { Router } = require('express');

const router = Router();

router.use(require('./trip.routes'));
router.use(require('./location.routes'));
router.use(require('./internal.routes'));
router.use(require('./bus.routes'));
router.use(require('./busRoute.routes'));

module.exports = router;
