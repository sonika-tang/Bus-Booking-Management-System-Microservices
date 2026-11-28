'use strict';
// Shared: identical in every service (CI-checked).
// JSON logs on stdout (collected by Alloy into Loki). Always pass requestId:
//   logger.warn({ requestId: req.id, tripId }, 'Seat conflict');
// Never log passwords, tokens, secrets or phone numbers. The redact list is only a safety net.

const pino = require('pino');
const config = require('../config');

module.exports = pino({
  level: config.logLevel,
  base: { service: config.serviceName },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
  redact: {
    paths: [
      'password',
      '*.password',
      'token',
      '*.token',
      'accessToken',
      '*.accessToken',
      'authorization',
      '*.authorization',
      'phone',
      '*.phone',
      'passengerPhone',
      '*.passengerPhone',
    ],
    censor: '[REDACTED]',
  },
});
