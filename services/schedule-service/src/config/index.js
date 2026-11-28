'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

module.exports = {
  serviceName: 'schedule-service',
  port: integer('PORT', 3002),
  logLevel: optional('LOG_LEVEL', 'info'),
  db: {
    host: required('DB_HOST'),
    port: integer('DB_PORT', 3306),
    database: required('DB_NAME'),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
  },
  jwtSecret: required('JWT_SECRET'),
  internalApiKey: required('INTERNAL_API_KEY'),

  // Schedule only
  currency: optional('CURRENCY', 'KHR'),
};
