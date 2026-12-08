import { Link, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { paths } from '../../app/paths.js';

function initialsOf(fullName = '') {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = Array.from(words[0])[0];
  const last = words.length > 1 ? Array.from(words.at(-1))[0] : '';
  return (first + last).toUpperCase();
}

export function AccountMenu() {
  const { status, user, logout } = useAuth();
  const navigate = useNavigate();

  if (status !== 'authenticated') {
    return (
      <div className="account">
        <Link className="button button--secondary account__button" to={paths.login()}>
          Log in
        </Link>
        <Link className="button account__button" to={paths.register()}>
          Register
        </Link>
      </div>
    );
  }

  const logOut = () => {
    logout();
    navigate(paths.home(), { replace: true });
  };

  return (
    <div className="account">
      <span className="account__user">
        <span className="account__avatar" aria-hidden="true">
          {initialsOf(user.fullName)}
        </span>
        <span className="account__name">
          <span className="visually-hidden">Logged in as </span>
          {user.fullName}
        </span>
      </span>
      <button type="button" className="button button--ghost button--small" onClick={logOut}>
        Log out
      </button>
    </div>
  );
}
