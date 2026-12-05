'use strict';

const config = require('../config');
const { callService } = require('../utils/httpClient');

function getTrip(tripId, requestId) {
  return callService({
    service: 'schedule-service',
    baseUrl: config.scheduleServiceUrl,
    path: '/internal/trips/' + encodeURIComponent(tripId),
    requestId,
  });
}

module.exports = { getTrip };
