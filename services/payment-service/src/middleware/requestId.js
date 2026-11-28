'use strict';
// Shared: identical in every service (CI-checked).
// Sets req.id from the gateway's X-Request-Id (or a new UUID) and returns it in the response.

const { randomUUID } = require('node:crypto');

const SAFE_ID = /^[A-Za-z0-9-]{8,128}$/; // accept only IDs that are safe to log

function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
}

module.exports = requestId;
