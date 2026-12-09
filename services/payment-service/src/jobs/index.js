'use strict';
// Loaded by the shared server.js: start() after the server listens, stop() on shutdown.
// Every PAYMENT_JOB_INTERVAL_SECONDS: background.service.runOnce() (payment checks and Booking retries).
// The next run is scheduled only when the previous one has finished, so runs never overlap.

const config = require('../config');
const background = require('../services/background.service');
const logger = require('../utils/logger');

let timer;
let running = null; // the promise of the run in progress
let stopped = true;

function schedule() {
  timer = setTimeout(run, config.jobs.intervalSeconds * 1000);
}

function run() {
  timer = undefined;
  running = background
    .runOnce({ shouldStop: () => stopped })
    .catch((err) => logger.error({ errorCode: err?.code }, 'Background payment run failed'))
    .finally(() => {
      running = null;
      if (!stopped) schedule();
    });
  return running;
}

function start() {
  if (!stopped) return; // already started
  stopped = false;
  schedule();
}

// Cancels the next run; a run in progress stops after its current payment. Returns a promise that settles
// when it has (server.js doesn't wait for it: a payment cut off mid-way is taken again once its lease ends).
function stop() {
  stopped = true;
  clearTimeout(timer);
  timer = undefined;
  return running ?? Promise.resolve();
}

module.exports = { start, stop };
