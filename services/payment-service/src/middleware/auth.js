'use strict';
// Shared: identical in every service (CI-checked).
// authenticate: checks the Bearer token (shared JWT_SECRET) and sets req.user = { userId, role }.
// requireRole(...roles): use after authenticate; answers 403 for any other role.

const jwt = require('jsonwebtoken');
const config = require('../config');
const AppError = require('../utils/AppError');

const ROLES = Object.freeze({ PASSENGER: 'PASSENGER', ADMIN: 'ADMIN' });

const unauthorized = () => new AppError(401, 'UNAUTHORIZED', 'A valid login token is required.');

function authenticate(req, _res, next) {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized());

  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    if (!payload.sub || !Object.values(ROLES).includes(payload.role)) return next(unauthorized());
    req.user = { userId: payload.sub, role: payload.role };
    return next();
  } catch {
    return next(unauthorized()); // expired, wrong signature or malformed
  }
}

function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.'));
    }
    return next();
  };
}

module.exports = { authenticate, requireRole, ROLES };
