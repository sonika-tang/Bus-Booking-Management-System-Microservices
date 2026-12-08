import { api } from './client.js';

// Identity & User service (docs/api-contract/01_Identity_Service.md).

/** POST /api/auth/register -> User */
export function register({ fullName, email, phone, password }) {
  return api.post('/api/auth/register', { fullName, email, phone, password }, { auth: false });
}

/** POST /api/auth/login -> { accessToken, tokenType, expiresIn, user } */
export function login({ email, password }) {
  return api.post('/api/auth/login', { email, password }, { auth: false });
}

/** GET /api/users/me -> User */
export function getMe() {
  return api.get('/api/users/me');
}
