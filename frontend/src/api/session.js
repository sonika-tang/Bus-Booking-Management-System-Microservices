import { tokenExpiry } from './jwt.js';

const STORAGE_KEY = 'bus-booking.session';

let current = readStored();

function readStored() {
  try {
    const session = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return session?.accessToken && session.user ? session : null;
  } catch {
    return null;
  }
}

export function isSessionExpired(session, now = Date.now()) {
  return !session || (session.expiresAt !== null && session.expiresAt <= now);
}

export function loadSession() {
  current = readStored();
  if (current && isSessionExpired(current)) {
    clearSession();
    return { session: null, expired: true };
  }
  return { session: current, expired: false };
}

export function getSession() {
  return current;
}

export function getAccessToken() {
  return current && !isSessionExpired(current) ? current.accessToken : null;
}

export function saveSession({ accessToken, user }) {
  current = { accessToken, user, expiresAt: tokenExpiry(accessToken) };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  return current;
}

export function updateSessionUser(user) {
  if (!current) return;
  current = { ...current, user };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
}

export function clearSession() {
  current = null;
  localStorage.removeItem(STORAGE_KEY);
}

export const SESSION_STORAGE_KEY = STORAGE_KEY;

const unauthorizedListeners = new Set();

export function onUnauthorized(listener) {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export function notifyUnauthorized() {
  for (const listener of unauthorizedListeners) listener();
}
