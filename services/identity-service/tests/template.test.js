'use strict';
// Shared: identical in every service (CI-checked).
// Tests the shared template (health, errors, request ID, metrics, auth). The database is mocked.

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const db = require('../src/config/db');
const requestId = require('../src/middleware/requestId');
const internalAuth = require('../src/middleware/internalAuth');
const { authenticate, requireRole, ROLES } = require('../src/middleware/auth');
const { errorHandler } = require('../src/middleware/errorHandler');

const token = (role) => jwt.sign({ sub: 'user-1', role }, process.env.JWT_SECRET, { algorithm: 'HS256' });

describe('health', () => {
  it('200 when the database answers, 503 when it does not', async () => {
    db.ping.mockResolvedValue(true);
    expect((await request(app).get('/health')).body).toMatchObject({ status: 'ok', db: 'ok' });
    db.ping.mockResolvedValue(false);
    expect((await request(app).get('/health')).status).toBe(503);
  });
});

describe('errors, request ID and metrics', () => {
  it('unknown route: contract error shape with the request ID', async () => {
    const res = await request(app).get('/no-such-route').set('X-Request-Id', 'abc123def456');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', requestId: 'abc123def456' });
    expect(res.headers['x-request-id']).toBe('abc123def456');
  });

  it('invalid JSON body: 400 VALIDATION_ERROR', async () => {
    const res = await request(app).post('/x').set('Content-Type', 'application/json').send('{ bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /metrics exposes HTTP metrics with the service label', async () => {
    const res = await request(app).get('/metrics');
    expect(res.text).toContain('http_requests_total');
    expect(res.text).toMatch(/service="[a-z]+-service"/);
  });
});

describe('auth middleware', () => {
  const mini = express();
  mini.use(requestId);
  mini.get('/admin', authenticate, requireRole(ROLES.ADMIN), (_req, res) => res.json({ data: 'ok' }));
  mini.get('/internal', internalAuth, (_req, res) => res.json({ data: 'ok' }));
  mini.use(errorHandler);

  const status = async (path, headers = {}) => (await request(mini).get(path).set(headers)).status;
  const bearer = (role) => ({ Authorization: `Bearer ${token(role)}` });

  it('401 without a token, 403 with the wrong role, 200 with the right role', async () => {
    expect(await status('/admin')).toBe(401);
    expect(await status('/admin', bearer('PASSENGER'))).toBe(403);
    expect(await status('/admin', bearer('ADMIN'))).toBe(200);
  });

  it('internal routes need X-Internal-Key', async () => {
    expect(await status('/internal')).toBe(403);
    expect(await status('/internal', { 'X-Internal-Key': process.env.INTERNAL_API_KEY })).toBe(200);
  });
});
