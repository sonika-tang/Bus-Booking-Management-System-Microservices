'use strict';

const config = require('../config');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { callService } = require('../utils/httpClient');

// Returns { bookingId, bookingReference, userId, status, totalAmount, currency, holdExpiresAt }, or null if not found.
async function getBooking(bookingId, requestId) {
  const { status, body } = await callService({
    service: 'booking-service',
    baseUrl: config.bookingServiceUrl,
    path: `/internal/bookings/${encodeURIComponent(bookingId)}`,
    requestId,
  });
  if (status === 404) return null;
  if (status === 200 && body?.data) return body.data;

  // For example 403: a wrong INTERNAL_API_KEY. Not the passenger's fault.
  logger.error({ requestId, target: 'booking-service', status }, 'Unexpected internal response');
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'booking-service is not available.');
}

module.exports = { getBooking };
