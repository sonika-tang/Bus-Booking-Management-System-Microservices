'use strict';
// Shared: identical in every service (CI-checked).
// Protects /internal/* routes: requires X-Internal-Key = INTERNAL_API_KEY (sent by utils/httpClient.js).

const { timingSafeEqual } = require('node:crypto');
const config = require('../config');
const AppError = require('../utils/AppError');

const expectedKey = Buffer.from(config.internalApiKey);

function internalAuth(req, _res, next) {
  const givenKey = Buffer.from(req.get('x-internal-key') || '');
  const valid = givenKey.length === expectedKey.length && timingSafeEqual(givenKey, expectedKey);
  return valid ? next() : next(new AppError(403, 'FORBIDDEN', 'Internal endpoint.'));
}

module.exports = internalAuth;
