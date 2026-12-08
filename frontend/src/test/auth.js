import { saveSession } from '../api/session.js';
import { createMockToken } from '../mocks/token.js';
import { MOCK_USERS } from '../mocks/fixtures.js';

/** Signs in as a seeded mock user ('passenger', 'otherPassenger' or 'admin') before rendering. */
export function signInAs(key, tokenOptions) {
  const { password: _password, ...user } = MOCK_USERS[key];
  const accessToken = createMockToken(user, tokenOptions);
  saveSession({ accessToken, user: { ...user, createdAt: '2026-11-01T00:00:00.000Z' } });
  return user;
}
