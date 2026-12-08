import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './useAuth.js';
import { ForbiddenPage } from '../../app/pages/ForbiddenPage.jsx';
import { paths } from '../../app/paths.js';

export function RequireAuth({ roles, forbiddenElement = <ForbiddenPage />, children }) {
  const { status, user, sessionExpired } = useAuth();
  const location = useLocation();

  if (status !== 'authenticated') {
    return <Navigate to={paths.login()} replace state={{ from: location, expired: sessionExpired }} />;
  }
  if (roles && !roles.includes(user.role)) return forbiddenElement;
  return children ?? <Outlet />;
}
