'use strict';

const { Router } = require('express');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');
const busController = require('../controllers/bus.controller');

const router = Router();
const adminOnly = [authenticate, requireRole(ROLES.ADMIN)];

router.post('/api/schedule/buses', adminOnly, busController.createBus);
router.get('/api/schedule/buses', adminOnly, busController.listBuses);

module.exports = router;
