import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './useAuth.js';
import { redirectAfterLogin } from './roles.js';

/**
 * Login and registration: a signed-in user goes on to the page that asked for a login, or home.
 * Uses the same rule as the login form, so both redirects agree right after logging in.
 */
export function GuestOnly() {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'authenticated') return <Navigate to={redirectAfterLogin(location.state?.from, user.role)} replace />;
  return <Outlet />;
}
