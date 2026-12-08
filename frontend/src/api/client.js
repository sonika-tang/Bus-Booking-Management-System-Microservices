import { ApiError, NETWORK_ERROR } from './ApiError.js';
import { getAccessToken, notifyUnauthorized } from './session.js';

// Empty = same origin: the Vite proxy in development, the API gateway in Docker.
const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

function toUrl(path) {
  const base = BASE_URL || globalThis.location?.origin || '';
  return new URL(path, base + '/').toString();
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const FALLBACK_CODES = { 400: 'VALIDATION_ERROR', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND' };

function fallbackCode(status) {
  if (FALLBACK_CODES[status]) return FALLBACK_CODES[status];
  if (status === 502 || status === 503 || status === 504) return 'DEPENDENCY_UNAVAILABLE';
  return status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR';
}

export async function request(path, { method = 'GET', body, auth = true, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = auth ? getAccessToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(toUrl(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError({
      status: 0,
      code: NETWORK_ERROR,
      message: 'Could not reach the server. Check your connection and try again.',
    });
  }

  const payload = await readJson(response);
  if (!response.ok) {
    const error = payload?.error;
    const apiError = new ApiError({
      status: response.status,
      code: error?.code ?? fallbackCode(response.status),
      message: error?.message ?? `The request failed (HTTP ${response.status}).`,
      details: error?.details ?? null,
      requestId: error?.requestId ?? response.headers.get('x-request-id'),
    });
    // Only an UNAUTHORIZED answer to a request that carried a token ends the session.
    // INVALID_CREDENTIALS (wrong password at login) must not.
    if (response.status === 401 && apiError.code === 'UNAUTHORIZED' && token) notifyUnauthorized();
    throw apiError;
  }
  return payload?.data;
}

export const api = {
  get: (path, options) => request(path, { ...options, method: 'GET' }),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
};
