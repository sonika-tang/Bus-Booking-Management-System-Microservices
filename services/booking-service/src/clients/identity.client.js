'use strict';

const config = require('../config');
const { callService } = require('../utils/httpClient');

function getUser(userId, requestId) {
  return callService({
    service: 'identity-service',
    baseUrl: config.identityServiceUrl,
    path: '/internal/users/' + encodeURIComponent(userId),
    requestId,
  });
}

module.exports = { getUser };
