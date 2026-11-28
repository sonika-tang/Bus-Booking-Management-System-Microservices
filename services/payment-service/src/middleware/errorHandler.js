'use strict';
// Shared: identical in every service (CI-checked).
// Turns every error into the contract shape: { error: { code, message, details?, requestId } }.
// Express 5 forwards errors thrown in async handlers here, so controllers need no try/catch.

const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

function notFound(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.originalUrl.split('?')[0]}.`));
}

// Request-body errors raised by express.json(), answered as 400 VALIDATION_ERROR.
const BODY_ERRORS = {
  'entity.parse.failed': 'Request body must be valid JSON.',
  'entity.too.large': 'Request body is too large.',
};

function toAppError(err) {
  if (err instanceof AppError) return err;
  if (BODY_ERRORS[err.type]) return new AppError(400, 'VALIDATION_ERROR', BODY_ERRORS[err.type]);
  return null;
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let error = toAppError(err);
  if (!error) {
    // Unexpected: log the details, show the client nothing internal.
    logger.error({ requestId: req.id, err }, 'Unhandled error');
    error = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong.');
  }

  const body = { code: error.code, message: error.message };
  if (error.details !== undefined) body.details = error.details;
  body.requestId = req.id;
  return res.status(error.status).json({ error: body });
}

module.exports = { notFound, errorHandler };
