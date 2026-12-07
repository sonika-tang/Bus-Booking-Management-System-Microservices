'use strict';
// Startup work, run by the shared server.js: seeds the admin account.
// server.js calls start() without await, so every error is caught and logged here.
// The seed never gives up: without it the system has no admin. It retries until it works or stop() is called.

const authService = require('../services/auth.service');
const logger = require('../utils/logger');

// First retries come quickly (a brief database hiccup), then every 30 seconds for as long as it takes.
const RETRY_DELAYS_MS = [2000, 5000, 10_000];
const STEADY_RETRY_MS = 30_000;

let retryTimer;
let stopped = false;

async function seedAdmin(attempt = 0) {
  try {
    const created = await authService.seedAdmin();
    logger.info(created ? 'Admin account seeded' : 'Admin account already exists');
  } catch (err) {
    if (stopped) return;
    const delay = RETRY_DELAYS_MS[attempt] ?? STEADY_RETRY_MS;
    logger.warn({ errorCode: err.code, attempt: attempt + 1, retryInMs: delay }, 'Admin seed failed, retrying');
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
