import { Link, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { paths } from '../../app/paths.js';

export function AccountMenu() {
  const { status, user, logout } = useAuth();
  const navigate = useNavigate();

  if (status !== 'authenticated') {
    return (
      <div className="account">
        <Link className="button button--ghost button--small" to={paths.login()}>
          Sign in
        </Link>
        <Link className="button button--small" to={paths.register()}>
          Register
        </Link>
      </div>
    );
  }

  const signOut = () => {
    logout();
    navigate(paths.home(), { replace: true });
  };

  return (
    <div className="account">
      <span className="account__name">{`Signed in as ${user.fullName}`}</span>
      <button type="button" className="button button--ghost button--small" onClick={signOut}>
        Sign out
      </button>
    </div>
  );
}
