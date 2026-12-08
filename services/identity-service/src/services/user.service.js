'use strict';

const AppError = require('../utils/AppError');
const userModel = require('../models/user.model');
const { toIsoUtc } = require('../utils/time');

// Row -> User object. Booking copies fullName and phone from the internal endpoint.
function toUser(row) {
  return {
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    createdAt: toIsoUtc(row.created_at),
  };
}

// Booking reads a 404 NOT_FOUND as "Passenger not found" unless the message starts with "No route for".
async function getUserById(userId) {
  const row = await userModel.findById(userId);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  return toUser(row);
}

module.exports = { toUser, getUserById };
