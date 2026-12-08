import { describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/node.js';
import { api } from './client.js';
import { ApiError, isTransientError } from './ApiError.js';
import { clearSession, onUnauthorized, saveSession } from './session.js';
import { createMockToken } from '../mocks/token.js';
import { MOCK_USERS } from '../mocks/fixtures.js';

const signIn = () => saveSession({ accessToken: createMockToken(MOCK_USERS.passenger), user: MOCK_USERS.passenger });

describe('api client', () => {
  it('returns the response data', async () => {
    server.use(http.get('*/api/ping', () => HttpResponse.json({ data: { pong: true } })));
    await expect(api.get('/api/ping')).resolves.toEqual({ pong: true });
  });

  it('turns the contract error envelope into an ApiError', async () => {
    server.use(
      http.post('*/api/bookings', () =>
        HttpResponse.json(
          {
            error: {
              code: 'SEAT_CONFLICT',
              message: 'Seat 12 is no longer available.',
              details: { unavailableSeats: [12] },
              requestId: 'req-1',
            },
          },
          { status: 409 },
        ),
      ),
    );
    const error = await api.post('/api/bookings', {}).catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'SEAT_CONFLICT',
      message: 'Seat 12 is no longer available.',
      details: { unavailableSeats: [12] },
      requestId: 'req-1',
    });
  });

  it('sends the bearer token when signed in', async () => {
    signIn();
    let header;
    server.use(
      http.get('*/api/echo', ({ request }) => {
        header = request.headers.get('authorization');
        return HttpResponse.json({ data: null });
      }),
    );
    await api.get('/api/echo');
    expect(header).toMatch(/^Bearer .+\..+\..+$/);
  });

  it('does not send a token when auth is false', async () => {
    signIn();
    let header = 'unset';
    server.use(
      http.post('*/api/auth/login', ({ request }) => {
        header = request.headers.get('authorization');
        return HttpResponse.json({ data: null });
      }),
    );
    await api.post('/api/auth/login', {}, { auth: false });
    expect(header).toBeNull();
  });

  it('reports UNAUTHORIZED for a request that carried a token', async () => {
    signIn();
    const listener = vi.fn();
    const stop = onUnauthorized(listener);
    server.use(
      http.get('*/api/users/me', () =>
        HttpResponse.json(
          { error: { code: 'UNAUTHORIZED', message: 'A valid login token is required.' } },
          { status: 401 },
        ),
      ),
    );
    await expect(api.get('/api/users/me')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does not end the session on INVALID_CREDENTIALS', async () => {
    clearSession();
    const listener = vi.fn();
    const stop = onUnauthorized(listener);
    await expect(
      api.post('/api/auth/login', { email: 'dara@example.com', password: 'wrong-password' }, { auth: false }),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' });
    expect(listener).not.toHaveBeenCalled();
    stop();
  });

  it('maps a non-JSON gateway failure to DEPENDENCY_UNAVAILABLE', async () => {
    server.use(http.get('*/api/down', () => new HttpResponse('<html>Bad Gateway</html>', { status: 502 })));
    const error = await api.get('/api/down').catch((caught) => caught);
    expect(error).toMatchObject({ status: 502, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(isTransientError(error)).toBe(true);
  });

  it('reports a network failure as NETWORK_ERROR', async () => {
    server.use(http.get('*/api/offline', () => HttpResponse.error()));
    const error = await api.get('/api/offline').catch((caught) => caught);
    expect(error).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    expect(isTransientError(error)).toBe(true);
  });
});
