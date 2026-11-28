'use strict';
// Shared: identical in every service (CI-checked).

const express = require('express');
const requestId = require('./middleware/requestId');
const requestLogger = require('./middleware/requestLogger');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { metricsMiddleware, metricsHandler } = require('./utils/metrics');
const healthRoutes = require('./routes/health.routes');
const routes = require('./routes');

const app = express();
app.disable('x-powered-by');

// Order matters: request ID first, error handler last.
app.use(requestId);
app.use(requestLogger);
app.use(metricsMiddleware);
app.use(express.json({ limit: '100kb' }));

app.use(healthRoutes); // GET /health
app.get('/metrics', metricsHandler); // Prometheus only, never routed by the gateway
app.use(routes); // this service's routes: src/routes/index.js

app.use(notFound);
app.use(errorHandler);

module.exports = app;
