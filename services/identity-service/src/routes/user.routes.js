'use strict';

const { Router } = require('express');
const user = require('../controllers/user.controller');
const { authenticate, requireRole, ROLES } = require('../middleware/auth');

const router = Router();

// /me must come before /:userId, or "me" is read as a user ID.
router.get('/api/users/me', authenticate, user.getMe);
router.get('/api/users/:userId', authenticate, requireRole(ROLES.ADMIN), user.getUser);

module.exports = router;
