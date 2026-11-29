'use strict';

const { Router } = require('express');
const locationController = require('../controllers/location.controller');

const router = Router();

router.get('/api/schedule/locations', locationController.listLocations);

module.exports = router;
