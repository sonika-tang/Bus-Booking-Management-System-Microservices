'use strict';
// The payment provider. Bakong KHQR is the only one: there is no mock and no fallback. The rest of the service
// uses only this file, so tests can stub the provider in one place.
// Logged once at startup: which Bakong environment and KHQR type are in use (never the token or the URL path).

const config = require('../config');
const logger = require('../utils/logger');
const bakong = require('./bakong.provider');

logger.info(
  { provider: bakong.name, bakongEnvironment: config.bakong.environment, accountType: config.bakong.accountType },
  'Payment provider ready',
);

module.exports = bakong;
