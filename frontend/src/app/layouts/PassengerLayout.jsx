import { Outlet } from 'react-router';
import { AccountMenu } from '../../features/auth/AccountMenu.jsx';
import { SessionWatcher } from '../../features/auth/SessionWatcher.jsx';
import { useAuth } from '../../features/auth/useAuth.js';
import { ROLES } from '../../features/auth/roles.js';
import { AppFooter } from './AppFooter.jsx';
import { AppHeader } from './AppHeader.jsx';
import { DemoBanner } from './DemoBanner.jsx';
import { SkipLink } from './SkipLink.jsx';
import { paths } from '../paths.js';

// The prototype's navigation also has Help; it is added when the Help page exists.
function navigationFor(user) {
  const links = [
    { to: paths.home(), label: 'Home', end: true },
    { to: paths.tripSearch(), label: 'Search Trips' },
  ];
  // Booking history is for passengers; an admin gets the admin area instead.
  if (user?.role === ROLES.PASSENGER) links.push({ to: paths.bookings(), label: 'My Bookings' });
  if (user?.role === ROLES.ADMIN) links.push({ to: paths.admin(), label: 'Admin' });
  return links;
}

export function PassengerLayout({ children }) {
  const { user } = useAuth();
  return (
    <div className="app">
      <SessionWatcher />
      <SkipLink />
      <DemoBanner />
      <AppHeader links={navigationFor(user)} account={<AccountMenu />} />
      <main id="main-content" className="app-main" tabIndex={-1}>
        {children ?? <Outlet />}
      </main>
      <AppFooter />
    </div>
  );
}
