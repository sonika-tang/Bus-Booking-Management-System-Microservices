'use strict';
// Shared: identical in every service (CI-checked).
// 200 { status: "ok", db: "ok" } or 503 { status: "error", db: "down" } (contract 00_Common.md §9).

const config = require('../config');
const db = require('../config/db');

async function getHealth(_req, res) {
  const dbOk = await db.ping();
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'error',
    service: config.serviceName,
    db: dbOk ? 'ok' : 'down',
  });
}

module.exports = { getHealth };
