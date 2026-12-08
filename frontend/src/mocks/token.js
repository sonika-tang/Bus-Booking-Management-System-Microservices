import { decodeJwtPayload } from '../api/jwt.js';

// Unsigned stand-in for Identity's JWT. Same payload shape as the contract ({ sub, role, iat, exp }),
// so the app's session code handles it exactly like a real token. Only the mock backend accepts it.
const MOCK_SIGNATURE = 'mock-signature';
const ROLES = ['PASSENGER', 'ADMIN'];

const base64url = (value) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createMockToken({ userId, role }, { now = Date.now(), lifetimeSeconds = 8 * 60 * 60 } = {}) {
  const iat = Math.floor(now / 1000);
  const header = base64url({ alg: 'none', typ: 'JWT' });
  const payload = base64url({ sub: userId, role, iat, exp: iat + lifetimeSeconds });
  return `${header}.${payload}.${MOCK_SIGNATURE}`;
}

/** { userId, role } for a valid unexpired mock token in an Authorization header, else null. */
export function readMockToken(authorization, now = Date.now()) {
  const [scheme, token] = (authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token || token.split('.')[2] !== MOCK_SIGNATURE) return null;
  const payload = decodeJwtPayload(token);
  if (!payload?.sub || !ROLES.includes(payload.role) || typeof payload.exp !== 'number') return null;
  if (payload.exp * 1000 <= now) return null;
  return { userId: payload.sub, role: payload.role };
}
