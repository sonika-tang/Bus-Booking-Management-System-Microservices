'use strict';

const { Router } = require('express');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');
const busRouteController = require('../controllers/busRoute.controller');

const router = Router();
const adminOnly = [authenticate, requireRole(ROLES.ADMIN)];

router.post('/api/schedule/routes', adminOnly, busRouteController.createRoute);
router.get('/api/schedule/routes', adminOnly, busRouteController.listRoutes);

module.exports = router;
