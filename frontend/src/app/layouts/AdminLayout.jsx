import { Outlet } from 'react-router';
import { AccountMenu } from '../../features/auth/AccountMenu.jsx';
import { SessionWatcher } from '../../features/auth/SessionWatcher.jsx';
import { AppFooter } from './AppFooter.jsx';
import { AppHeader } from './AppHeader.jsx';
import { DemoBanner } from './DemoBanner.jsx';
import { SkipLink } from './SkipLink.jsx';
import { paths } from '../paths.js';

/** Administrator pages (#21). Only reachable by the ADMIN role. */
export function AdminLayout() {
  const links = [
    { to: paths.admin(), label: 'Dashboard', end: true },
    { to: paths.adminBuses(), label: 'Buses' },
    { to: paths.adminRoutes(), label: 'Routes' },
    { to: paths.adminTrips(), label: 'Trips' },
    { to: paths.home(), label: 'Passenger site', end: true },
  ];
  return (
    <div className="app app--admin">
      <SessionWatcher />
      <SkipLink />
      <DemoBanner />
      <AppHeader variant="admin" links={links} account={<AccountMenu />} />
      <main id="main-content" className="app-main" tabIndex={-1}>
        <div className="container">
          <Outlet />
        </div>
      </main>
      <AppFooter />
    </div>
  );
}
