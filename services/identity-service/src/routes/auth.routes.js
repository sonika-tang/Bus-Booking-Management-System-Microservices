'use strict';

const { Router } = require('express');
const auth = require('../controllers/auth.controller');

const router = Router();

router.post('/api/auth/register', auth.register);
router.post('/api/auth/login', auth.login);

module.exports = router;
