'use strict';
// Shared: identical in booking-service and payment-service (CI-checked).
// The only way to call another service: sends X-Internal-Key and X-Request-Id, 3-second timeout.
// Returns { status, body } for 2xx/4xx. Throws 503 DEPENDENCY_UNAVAILABLE if the service is down or answers 5xx.
//   const { status, body } = await callService({ service: 'schedule-service', baseUrl: config.scheduleServiceUrl,
//     path: `/internal/trips/${tripId}`, requestId: req.id });

const config = require('../config');
const logger = require('./logger');
const AppError = require('./AppError');

const TIMEOUT_MS = 3000;

async function callService({ service, baseUrl, method = 'GET', path, body, requestId }) {
  const start = Date.now();
  const log = { requestId, target: service, method, path };
  const unavailable = () => new AppError(503, 'DEPENDENCY_UNAVAILABLE', `${service} is not available.`);

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Key': config.internalApiKey,
        ...(requestId ? { 'X-Request-Id': requestId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    logger.error(
      { ...log, durationMs: Date.now() - start, reason: err.name === 'TimeoutError' ? 'timeout' : err.message },
      'Internal call failed',
    );
    throw unavailable();
  }

  const responseBody = await response.json().catch(() => null);
  const durationMs = Date.now() - start;
  if (response.status >= 500) {
    logger.error({ ...log, status: response.status, durationMs }, 'Internal call failed');
    throw unavailable();
  }
  logger.info({ ...log, status: response.status, durationMs }, 'Internal call completed');
  return { status: response.status, body: responseBody };
}

module.exports = { callService };
