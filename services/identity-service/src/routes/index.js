'use strict';
// All identity-service routes. One file per resource, registered here.
// Use the full contract paths (/api/auth/login): never mount a router under a prefix.

const { Router } = require('express');

const router = Router();

router.use(require('./auth.routes'));
router.use(require('./user.routes'));
router.use(require('./internal.routes'));

module.exports = router;
