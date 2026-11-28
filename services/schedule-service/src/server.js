'use strict';
// Shared: identical in every service (CI-checked).

const fs = require('node:fs');
const path = require('node:path');
const app = require('./app');
const config = require('./config');
const db = require('./config/db');
const logger = require('./utils/logger');

// Optional background jobs: a service may add src/jobs/index.js exporting start() and stop().
const jobsFile = path.join(__dirname, 'jobs', 'index.js');
const jobs = fs.existsSync(jobsFile) ? require(jobsFile) : { start() {}, stop() {} };

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, `${config.serviceName} listening`);
  jobs.start();
});

// Graceful shutdown (docker compose stop/down): stop jobs, finish open requests, close the DB pool.
function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  jobs.stop();
  server.close(async () => {
    await db.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
