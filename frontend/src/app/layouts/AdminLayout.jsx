import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { AccountMenu } from '../../features/auth/AccountMenu.jsx';
import { SessionWatcher } from '../../features/auth/SessionWatcher.jsx';
import { AppFooter } from './AppFooter.jsx';
import { AppHeader } from './AppHeader.jsx';
import { DemoBanner } from './DemoBanner.jsx';
import { SkipLink } from './SkipLink.jsx';
import { paths } from '../paths.js';

const SECTIONS = [
  { to: paths.admin(), label: 'Dashboard', end: true },
  { to: paths.adminBuses(), label: 'Buses' },
  { to: paths.adminRoutes(), label: 'Routes' },
  { to: paths.adminTrips(), label: 'Trips & schedules' },
  { to: paths.adminBookings(), label: 'Bookings' },
];

export function AdminLayout() {
  const { pathname } = useLocation();
  const navRef = useRef(null);

  useEffect(() => {
    const showActiveTab = () => {
      const list = navRef.current?.querySelector('.admin-nav__list');
      const tab = list?.querySelector('.admin-nav__link.active');
      if (!tab) return;
      const edge = 12; // matches the row's padding
      const row = list.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      if (box.right > row.right - edge) list.scrollLeft += box.right - row.right + edge;
      else if (box.left < row.left + edge) list.scrollLeft -= row.left + edge - box.left;
    };
    let current = true;
    showActiveTab();
    document.fonts?.ready.then(() => current && showActiveTab());
    return () => {
      current = false;
    };
  }, [pathname]);

  return (
    <div className="app app--admin">
      <SessionWatcher />
      <SkipLink />
      <DemoBanner />
      <AppHeader variant="admin" account={<AccountMenu />} />
      <div className="admin-shell">
        <nav ref={navRef} className="admin-nav" aria-label="Admin">
          <ul className="admin-nav__list">
            {SECTIONS.map((section) => (
              <li key={section.to}>
                <NavLink to={section.to} end={section.end} className="admin-nav__link">
                  {section.label}
                </NavLink>
              </li>
            ))}
            <li className="admin-nav__aside">
              <NavLink to={paths.home()} end className="admin-nav__link admin-nav__link--quiet">
                Passenger site
              </NavLink>
            </li>
          </ul>
        </nav>
        <main id="main-content" className="app-main admin-main" tabIndex={-1}>
          <div className="admin-content">
            <Outlet />
          </div>
        </main>
      </div>
      <AppFooter />
    </div>
  );
}
