'use strict';

const payments = require('../services/payment.service');
const verification = require('../services/verification.service');
const AppError = require('../utils/AppError');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(field, value) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { [field]: 'Must be a UUID.' });
  }
  return value.toLowerCase();
}

// Reads only bookingId: an amount sent by the client is ignored.
async function createPayment(req, res) {
  const bookingId = requireUuid('bookingId', req.body?.bookingId);
  const { created, payment } = await payments.createPayment({
    bookingId,
    userId: req.user.userId,
    requestId: req.id,
  });
  res.status(created ? 201 : 200).json({ data: payment });
}

async function getPayment(req, res) {
  const paymentId = requireUuid('paymentId', req.params.paymentId);
  res.json({ data: await payments.getPayment({ paymentId, user: req.user }) });
}

// No body is read: the provider's answer and the stored payment decide everything.
async function checkPayment(req, res) {
  const paymentId = requireUuid('paymentId', req.params.paymentId);
  res.json({ data: await verification.checkPayment({ paymentId, user: req.user, requestId: req.id }) });
}

module.exports = { createPayment, getPayment, checkPayment };
