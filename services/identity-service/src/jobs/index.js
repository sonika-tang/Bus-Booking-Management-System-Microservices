'use strict';
// Startup work, run by the shared server.js: seeds the admin account.
// server.js calls start() without await, so every error is caught and logged here.

const authService = require('../services/auth.service');
const logger = require('../utils/logger');

// Compose waits for identity-db to be healthy, so retries only cover a brief hiccup.
const RETRY_DELAYS_MS = [2000, 5000];

let retryTimer;
let stopped = false;

async function seedAdmin(attempt = 0) {
  try {
    const created = await authService.seedAdmin();
    logger.info(created ? 'Admin account seeded' : 'Admin account already exists');
  } catch (err) {
    if (stopped) return;
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      logger.error({ errorCode: err.code, reason: err.message }, 'Admin seed failed');
      return;
    }
    logger.warn({ errorCode: err.code, retryInMs: delay }, 'Admin seed failed, retrying');
    retryTimer = setTimeout(() => seedAdmin(attempt + 1), delay);
  }
}

function start() {
  stopped = false;
  seedAdmin();
}

function stop() {
  stopped = true;
  clearTimeout(retryTimer);
}

module.exports = { start, stop };
