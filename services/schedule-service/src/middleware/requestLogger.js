'use strict';
// Shared: identical in every service (CI-checked).
// One JSON log line per request: 5xx = error, 4xx = warn, otherwise info. Skips /health and /metrics.

const logger = require('../utils/logger');

const SKIP_PATHS = new Set(['/health', '/metrics']);

function requestLogger(req, res, next) {
  const path = req.originalUrl.split('?')[0]; // never log query strings
  if (SKIP_PATHS.has(path)) return next();

  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    const status = res.statusCode;
    const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
    logger[level]({ requestId: req.id, method: req.method, path, status, durationMs }, 'Request completed');
  });
  return next();
}

module.exports = requestLogger;
