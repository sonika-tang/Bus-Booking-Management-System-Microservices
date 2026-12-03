'use strict';

const { expireUnpaidBookings } = require('../services/booking.service');
const logger = require('../utils/logger');

let interval;
let running = false;

async function expireHolds() {
  if (running) return;
  running = true;
  try {
    await expireUnpaidBookings();
  } catch (error) {
    logger.error({ errorCode: error.code }, 'Booking expiry sweep failed');
  } finally {
    running = false;
  }
}

function start() {
  interval ??= setInterval(expireHolds, 30_000);
}

function stop() {
  clearInterval(interval);
  interval = undefined;
}

module.exports = { start, stop };
