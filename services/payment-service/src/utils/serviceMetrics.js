'use strict';
// Payment metrics (contract 04_Payment_Service.md, "Metrics"), on the shared registry of utils/metrics.js.
// Labels are fixed small sets: never a payment ID, booking ID, md5, transaction hash or token.

const { client, register } = require('./metrics');

const PROVIDERS = ['BAKONG']; // the only provider (legacy MOCK rows are never checked or counted again)
const STATUSES = ['PENDING', 'PAID', 'FAILED', 'EXPIRED'];
const RESULTS = ['PAID', 'NOT_FOUND', 'FAILED', 'error', 'invalid'];

// One count per committed status change: PENDING when a payment is created, then PAID, FAILED or EXPIRED.
const paymentsTotal = new client.Counter({
  name: 'payments_total',
  help: 'Committed payment status changes (PENDING = created).',
  labelNames: ['status', 'provider'],
  registers: [register],
});

// One count per provider check: its answer, or error (failed or timed out) / invalid (unexpected answer).
const providerRequests = new client.Counter({
  name: 'payment_provider_requests_total',
  help: 'Payment provider status checks, by result.',
  labelNames: ['provider', 'result'],
  registers: [register],
});

const providerDuration = new client.Histogram({
  name: 'payment_provider_request_duration_seconds',
  help: 'Payment provider status check duration in seconds.',
  labelNames: ['provider'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

for (const provider of PROVIDERS) {
  for (const status of STATUSES) paymentsTotal.inc({ status, provider }, 0);
  for (const result of RESULTS) providerRequests.inc({ provider, result }, 0);
}

module.exports = { paymentsTotal, providerRequests, providerDuration };
