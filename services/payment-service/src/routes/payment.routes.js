'use strict';

const { Router } = require('express');
const payment = require('../controllers/payment.controller');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');

const router = Router();

router.post('/api/payments', authenticate, requireRole(ROLES.PASSENGER), payment.createPayment);
router.get('/api/payments/:paymentId', authenticate, payment.getPayment); // owner or admin: checked in the service

module.exports = router;
