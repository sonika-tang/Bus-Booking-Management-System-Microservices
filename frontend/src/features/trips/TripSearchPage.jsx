import { Link } from 'react-router';
import { PlaceholderPage } from '../../components/PlaceholderPage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { paths } from '../../app/paths.js';
import { MOCK_DEMO_SEATS, MOCK_DEMO_TRIP_ID } from '../../mocks/demo.js';

export function TripSearchPage() {
  return (
    <div className="container">
      <PlaceholderPage title="Find a trip" issue={17}>
        {import.meta.env.VITE_API_MOCKS === 'true' && (
          <Notice title="Mock mode shortcut">
            <p>Trip search is not built yet. Open checkout directly with a sample trip:</p>
            <Link className="button button--small" to={paths.checkout(MOCK_DEMO_TRIP_ID, MOCK_DEMO_SEATS)}>
              {`Checkout: seats ${MOCK_DEMO_SEATS.join(', ')}`}
            </Link>
          </Notice>
        )}
      </PlaceholderPage>
    </div>
  );
}
