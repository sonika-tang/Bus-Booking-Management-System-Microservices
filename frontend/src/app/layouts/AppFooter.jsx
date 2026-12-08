import { Link } from 'react-router';
import { paths } from '../paths.js';
import { useAuth } from '../../features/auth/useAuth.js';
import { ROLES } from '../../features/auth/roles.js';

// Text and contact details as in the Domnaer prototype. Its Help link is added when the Help page exists.
export function AppFooter() {
  const { user } = useAuth();
  return (
    <footer className="app-footer">
      <div className="app-footer__inner">
        <div className="app-footer__column">
          <p className="app-footer__brand">Domnaer</p>
          <p>Domestic bus booking for Cambodia. A university DevOps project.</p>
          <p>All trips, buses and prices on this site are demo data.</p>
        </div>
        <nav className="app-footer__column" aria-labelledby="footer-links-heading">
          <h2 id="footer-links-heading" className="app-footer__heading">
            Links
          </h2>
          <ul className="app-footer__links">
            <li>
              <Link to={paths.tripSearch()}>Search Trips</Link>
            </li>
            {user?.role === ROLES.PASSENGER && (
              <li>
                <Link to={paths.bookings()}>My Bookings</Link>
              </li>
            )}
          </ul>
        </nav>
        <div className="app-footer__column">
          <h2 className="app-footer__heading">Contact</h2>
          <p>support@domnaer.example</p>
          <p>+855 23 000 000</p>
          <p>Support: 7:00–21:00 daily</p>
        </div>
      </div>
    </footer>
  );
}
