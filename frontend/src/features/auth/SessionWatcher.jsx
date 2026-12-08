import { useEffect, useEffectEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { paths } from '../../app/paths.js';

export function SessionWatcher() {
  const { onExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const goToLogin = useEffectEvent(() => {
    if (location.pathname === paths.login()) return;
    navigate(paths.login(), { replace: true, state: { from: location, expired: true } });
  });

  useEffect(() => onExpired(() => goToLogin()), [onExpired]);
  return null;
}
