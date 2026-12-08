import { describe, expect, it } from 'vitest';
import { clearSession, getAccessToken, getSession, loadSession, saveSession, SESSION_STORAGE_KEY } from './session.js';
import { decodeJwtPayload, tokenExpiry } from './jwt.js';
import { createMockToken } from '../mocks/token.js';
import { MOCK_USERS } from '../mocks/fixtures.js';

const user = MOCK_USERS.passenger;

describe('jwt', () => {
  it('reads the payload and expiry without verifying', () => {
    const token = createMockToken(user, { now: 1_000_000_000_000, lifetimeSeconds: 60 });
    expect(decodeJwtPayload(token)).toMatchObject({ sub: user.userId, role: 'PASSENGER' });
    expect(tokenExpiry(token)).toBe(1_000_000_000_000 + 60_000);
  });

  it('returns null for malformed tokens', () => {
    expect(decodeJwtPayload('not-a-token')).toBeNull();
    expect(decodeJwtPayload('a.%%%.c')).toBeNull();
    expect(tokenExpiry(undefined)).toBeNull();
  });
});

describe('session', () => {
  it('persists across a reload', () => {
    const token = createMockToken(user);
    saveSession({ accessToken: token, user });
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)).accessToken).toBe(token);
    expect(loadSession()).toMatchObject({ session: { accessToken: token, user }, expired: false });
    expect(getAccessToken()).toBe(token);
  });

  it('drops an expired session when loading', () => {
    const token = createMockToken(user, { now: Date.now() - 10 * 60 * 60 * 1000 });
    saveSession({ accessToken: token, user });
    expect(getAccessToken()).toBeNull();
    expect(loadSession()).toEqual({ session: null, expired: true });
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('clears the session', () => {
    saveSession({ accessToken: createMockToken(user), user });
    clearSession();
    expect(getSession()).toBeNull();
    expect(getAccessToken()).toBeNull();
  });
});
