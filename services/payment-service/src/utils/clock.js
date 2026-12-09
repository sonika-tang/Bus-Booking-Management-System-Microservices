'use strict';
// The service's current time. Every payment rule (QR deadlines, expiry, check throttling, job backoff) reads the
// time here, so tests can move it with jest.spyOn(clock, 'now').

module.exports = { now: () => new Date() };
