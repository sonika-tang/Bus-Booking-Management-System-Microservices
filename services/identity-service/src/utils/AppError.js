'use strict';
// Shared: identical in every service (CI-checked).
// An expected failure with a contract status and code (docs/api-contract/00_Common.md §8):
//   throw new AppError(409, 'SEAT_CONFLICT', 'Seat 12 is no longer available.', { unavailableSeats: [12] });

class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

module.exports = AppError;
