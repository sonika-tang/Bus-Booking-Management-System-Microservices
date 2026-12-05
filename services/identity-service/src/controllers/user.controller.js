'use strict';

const AppError = require('../utils/AppError');
const userService = require('../services/user.service');

// Any UUID version
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getMe(req, res) {
  res.json({ data: await userService.getUserById(req.user.userId) });
}

// Used by both GET /api/users/:userId (ADMIN) and GET /internal/users/:userId (Booking).
async function getUser(req, res) {
  const { userId } = req.params;
  if (!UUID_PATTERN.test(userId)) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  res.json({ data: await userService.getUserById(userId) });
}

module.exports = { getMe, getUser };
