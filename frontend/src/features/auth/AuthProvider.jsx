import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AuthContext } from './authContext.js';
import { AccountCreatedLoginError } from './errors.js';
import * as identity from '../../api/identity.js';
import {
  clearSession,
  loadSession,
  onUnauthorized,
  saveSession,
  SESSION_STORAGE_KEY,
  updateSessionUser,
} from '../../api/session.js';

const MAX_TIMER_MS = 2_147_483_647; // setTimeout limit (~24.8 days)

const anonymous = (sessionExpired = false) => ({ status: 'anonymous', user: null, expiresAt: null, sessionExpired });
const authenticated = (session) => ({
  status: 'authenticated',
  user: session.user,
  expiresAt: session.expiresAt,
  sessionExpired: false,
});

function initialState() {
  const { session, expired } = loadSession();
  return session ? authenticated(session) : anonymous(expired);
}

export function AuthProvider({ children }) {
  const [state, setState] = useState(initialState);
  const expiryListeners = useRef(new Set());

  const expire = useCallback(() => {
    clearSession();
    setState(anonymous(true));
    for (const listener of expiryListeners.current) listener();
  }, []);

  // Any API call that carried our token and got 401 UNAUTHORIZED.
  useEffect(() => onUnauthorized(expire), [expire]);

  useEffect(() => {
    if (state.status !== 'authenticated' || state.expiresAt === null) return undefined;
    // setTimeout can fire a little early, so wait again if the token hasn't expired yet.
    let timer;
    const schedule = () => {
      timer = setTimeout(
        () => (state.expiresAt <= Date.now() ? expire() : schedule()),
        Math.min(Math.max(0, state.expiresAt - Date.now()), MAX_TIMER_MS),
      );
    };
    schedule();
    return () => clearTimeout(timer);
  }, [state.status, state.expiresAt, expire]);

  const verifyStoredSession = useEffectEvent(() => {
    if (state.status !== 'authenticated') return;
    identity.getMe().then(
      (user) => {
        updateSessionUser(user);
        setState((current) => (current.status === 'authenticated' ? { ...current, user } : current));
      },
      () => {},
    );
  });
  useEffect(() => verifyStoredSession(), []);

  // Logging in or out in another tab applies here too.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== SESSION_STORAGE_KEY) return;
      const { session } = loadSession();
      setState(session ? authenticated(session) : anonymous());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const result = await identity.login({ email, password });
    const session = saveSession({ accessToken: result.accessToken, user: result.user });
    setState(authenticated(session));
    return result.user;
  }, []);

  const register = useCallback(
    async ({ fullName, email, phone, password }) => {
      await identity.register({ fullName, email, phone, password });
      try {
        return await login({ email, password });
      } catch (cause) {
        throw new AccountCreatedLoginError(cause);
      }
    },
    [login],
  );

  const logout = useCallback(() => {
    clearSession();
    setState(anonymous());
  }, []);

  const onExpired = useCallback((listener) => {
    expiryListeners.current.add(listener);
    return () => expiryListeners.current.delete(listener);
  }, []);

  const value = useMemo(
    () => ({
      status: state.status,
      user: state.user,
      sessionExpired: state.sessionExpired,
      login,
      register,
      logout,
      onExpired,
    }),
    [state.status, state.user, state.sessionExpired, login, register, logout, onExpired],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}
