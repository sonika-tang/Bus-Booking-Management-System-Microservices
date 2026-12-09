'use strict';

const { Router } = require('express');
const payment = require('../controllers/payment.controller');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');

const router = Router();
const passenger = [authenticate, requireRole(ROLES.PASSENGER)]; // owner: checked in the service

// Bakong is the only provider: a payment is paid in a real banking app, never through this API (no mock-pay).
router.post('/api/payments', ...passenger, payment.createPayment);
router.get('/api/payments/:paymentId', authenticate, payment.getPayment); // owner or admin: checked in the service
router.post('/api/payments/:paymentId/check', ...passenger, payment.checkPayment);

module.exports = router;
