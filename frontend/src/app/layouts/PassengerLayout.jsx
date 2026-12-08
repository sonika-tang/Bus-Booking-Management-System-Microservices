import { Outlet } from 'react-router';
import { AccountMenu } from '../../features/auth/AccountMenu.jsx';
import { SessionWatcher } from '../../features/auth/SessionWatcher.jsx';
import { useAuth } from '../../features/auth/useAuth.js';
import { ROLES } from '../../features/auth/roles.js';
import { AppFooter } from './AppFooter.jsx';
import { AppHeader } from './AppHeader.jsx';
import { SkipLink } from './SkipLink.jsx';
import { paths } from '../paths.js';

export function PassengerLayout({ children }) {
  const { user } = useAuth();
  const isAdmin = user?.role === ROLES.ADMIN;
  const links = [
    { to: paths.home(), label: 'Home', end: true },
    { to: paths.tripSearch(), label: 'Find trips' },
    // Booking history is for passengers; an admin gets the admin area instead.
    isAdmin ? { to: paths.admin(), label: 'Admin' } : { to: paths.bookings(), label: 'My bookings' },
  ];
  return (
    <div className="app">
      <SessionWatcher />
      <SkipLink />
      <AppHeader links={links} account={<AccountMenu />} />
      <main id="main-content" className="app-main" tabIndex={-1}>
        {children ?? <Outlet />}
      </main>
      <AppFooter />
    </div>
  );
}
