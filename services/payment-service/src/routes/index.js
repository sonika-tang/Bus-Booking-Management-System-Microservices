'use strict';
// All payment-service routes. Add one file per resource and register it here.
// Use the full contract paths (/api/payments/:paymentId): never mount a router under a prefix.

const { Router } = require('express');

const router = Router();
router.use(require('./payment.routes'));

module.exports = router;
