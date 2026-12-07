'use strict';

const { Router } = require('express');
const internalAuth = require('../middleware/internalAuth');
const user = require('../controllers/user.controller');

const router = Router();

// Called by Booking to copy the passenger's name and phone. Never routed by the gateway.
router.get('/internal/users/:userId', internalAuth, user.getUser);

module.exports = router;
