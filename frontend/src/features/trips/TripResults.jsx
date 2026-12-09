import { useAsync } from '../../hooks/useAsync.js';
import { searchTrips } from '../../api/schedule.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Icon } from '../../components/Icon.jsx';
import { formatDate } from '../../utils/format.js';
import { TripCard } from './TripCard.jsx';

/** Results for a valid search: loading skeletons, an error with retry, no trips, or the trip cards. */
export function TripResults({ search }) {
  const { origin, destination, date } = search;
  const results = useAsync(() => searchTrips(search), [origin, destination, date]);
  const trips = results.data;
  const count = trips ? `${trips.length} ${trips.length === 1 ? 'trip' : 'trips'}` : '';

  return (
    <section className="trip-results" aria-labelledby="trip-results-title">
      <div className="card trip-results__summary">
        <h2 id="trip-results-title" className="trip-results__route">
          {origin}
          <Icon name="arrowRight" size={18} />
          <span className="visually-hidden"> to </span>
          {destination}
        </h2>
        <span className="trip-results__date">{formatDate(date)}</span>
        <span className="trip-results__count" aria-live="polite">
          {results.loading ? 'Searching…' : count}
        </span>
      </div>

      {results.loading && <ResultsSkeleton />}

      {results.error && <ErrorMessage error={results.error} title="We couldn't load trips" onRetry={results.reload} />}

      {trips?.length === 0 && (
        <div className="card">
          <EmptyState
            icon={<Icon name="search" size={24} />}
            title="No trips on this date"
            description={`There are no buses from ${origin} to ${destination} on ${formatDate(date)}. Try another date.`}
          />
        </div>
      )}

      {trips?.length > 0 && (
        <>
          <ul className="trip-list">
            {trips.map((trip) => (
              <li key={trip.tripId}>
                <TripCard trip={trip} />
              </li>
            ))}
          </ul>
          <p className="trip-results__note">All times are Phnom Penh time. Fares are per seat, in riel.</p>
        </>
      )}
    </section>
  );
}

function ResultsSkeleton() {
  return (
    <ul className="trip-list" aria-hidden="true">
      {[60, 55, 62].map((width) => (
        <li key={width} className="card trip-card trip-card--loading">
          <span className="skeleton" style={{ height: 26, width: `${width}%` }} />
          <span className="skeleton" style={{ height: 14, width: `${width - 20}%` }} />
        </li>
      ))}
    </ul>
  );
}
