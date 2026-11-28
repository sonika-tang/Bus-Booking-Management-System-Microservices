'use strict';
// Shared: identical in every service (CI-checked).
// GET /health: used by Docker health checks and the gateway's /health/<service>.

const { Router } = require('express');
const { getHealth } = require('../controllers/health.controller');

const router = Router();
router.get('/health', getHealth);

module.exports = router;
