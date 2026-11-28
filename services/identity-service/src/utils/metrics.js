'use strict';
// Shared: identical in every service (CI-checked).
// Prometheus metrics for GET /metrics: request count and duration by route pattern, plus process metrics.
// Add service metrics on the same registry, e.g. in src/utils/serviceMetrics.js:
//   new client.Counter({ name: 'bookings_created_total', help: '...', labelNames: ['result'], registers: [register] });

const client = require('prom-client');
const config = require('../config');

const register = new client.Registry();
register.setDefaultLabels({ service: config.serviceName });
client.collectDefaultMetrics({ register });

const labelNames = ['method', 'route', 'status'];
const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'HTTP requests handled.',
  labelNames,
  registers: [register],
});
const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds.',
  labelNames,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

const SKIP_PATHS = new Set(['/health', '/metrics']);

function metricsMiddleware(req, res, next) {
  if (SKIP_PATHS.has(req.originalUrl.split('?')[0])) return next();

  const endTimer = httpRequestDuration.startTimer();
  res.on('finish', () => {
    // Route PATTERN (/api/bookings/:bookingId), never the raw URL: one time series per route.
    const route = req.route ? `${req.baseUrl}${req.route.path}` : 'unmatched';
    const labels = { method: req.method, route, status: String(res.statusCode) };
    httpRequestsTotal.inc(labels);
    endTimer(labels);
  });
  return next();
}

async function metricsHandler(_req, res) {
  res.set('Content-Type', register.contentType);
  res.send(await register.metrics());
}

module.exports = { client, register, metricsMiddleware, metricsHandler };
