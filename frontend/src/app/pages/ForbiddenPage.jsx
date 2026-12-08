import { Link, useLocation, useNavigate } from 'react-router';
import { Icon } from '../../components/Icon.jsx';
import { useAuth } from '../../features/auth/useAuth.js';
import { isAdminPath, ROLES } from '../../features/auth/roles.js';
import { paths } from '../paths.js';

export function ForbiddenPage() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isPassenger = user?.role === ROLES.PASSENGER;
  // A passenger on an admin page may want to switch accounts: log out, then log in and come back here.
  const offerAdminLogin = isPassenger && isAdminPath(location.pathname);

  const logInAsAdmin = () => {
    logout();
    navigate(paths.login(), { replace: true, state: { from: location } });
  };

  return (
    <section className="error-page">
      <div className="error-page__inner">
        <span className="error-page__icon error-page__icon--warning">
          <Icon name="lock" size={32} />
        </span>
        <p className="error-page__code">403 · NO ACCESS</p>
        <h1 className="error-page__title">You don&apos;t have access to this page</h1>
        <div className="error-page__actions">
          <Link className="button" to={paths.home()}>
            Back to home
          </Link>
          {isPassenger && (
            <Link className="button button--secondary" to={paths.bookings()}>
              My bookings
            </Link>
          )}
          {offerAdminLogin && (
            <button type="button" className="button button--secondary" onClick={logInAsAdmin}>
              Log in as administrator
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
