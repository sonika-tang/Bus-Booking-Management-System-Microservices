import { Link, useSearchParams } from 'react-router';
import { listTripsByDate } from '../../api/schedule.js';
import { listTripBookings } from '../../api/bookings.js';
import { useAsync } from '../../hooks/useAsync.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { FormField } from '../../components/FormField.jsx';
import { Loading } from '../../components/Loading.jsx';
import { Notice } from '../../components/Notice.jsx';
import { SelectField } from '../../components/SelectField.jsx';
import { formatDate, formatTime, isIsoDate, todayInPhnomPenh } from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { TripBookingsTable } from './TripBookingsTable.jsx';

const STATUS_SUFFIX = { CANCELLED: ' (cancelled)' };

/**
 * Bookings, one trip at a time (?date=YYYY-MM-DD&tripId=). The API has no "all bookings" list, so the
 * admin picks a Phnom Penh day, then one of its trips (Domnaer concept: per-trip lists for one date).
 */
export function BookingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('date');
  const date = isIsoDate(requested) ? requested : todayInPhnomPenh();
  const trips = useAsync(() => listTripsByDate(date), [date]);

  const requestedTrip = searchParams.get('tripId') ?? '';
  const trip = trips.data?.find((item) => item.tripId === requestedTrip) ?? null;
  const tripId = trip?.tripId ?? '';
  // A tripId from the link that is not among this day's trips: say so instead of ignoring it.
  const missingTrip = requestedTrip !== '' && trips.data !== undefined && trip === null;
  const bookings = useAsync(() => (tripId ? listTripBookings(tripId) : Promise.resolve(null)), [tripId]);

  const select = (next) => {
    const params = Object.fromEntries(Object.entries({ date, ...next }).filter(([, value]) => value));
    setSearchParams(params);
  };

  let tripPicker;
  if (trips.loading) tripPicker = <Loading inline label="Loading trips…" />;
  else if (trips.error) tripPicker = <ErrorMessage error={trips.error} onRetry={trips.reload} />;
  else if (trips.data.length === 0) {
    tripPicker = <EmptyState title="No trips on this day" description={`Nothing leaves on ${formatDate(date)}.`} />;
  } else {
    tripPicker = (
      <SelectField
        label="Trip"
        name="tripId"
        placeholder="Choose a trip"
        value={tripId}
        onChange={(event) => select({ tripId: event.target.value })}
        options={trips.data.map((item) => ({
          value: item.tripId,
          label: `${formatTime(item.departureTime)} ${item.route.origin} → ${item.route.destination} · ${
            item.bus.name
          }${STATUS_SUFFIX[item.status] ?? ''}`,
        }))}
      />
    );
  }

  return (
    <section className="page">
      <div className="page-header">
        <h1>Bookings</h1>
      </div>
      <div className="card">
        <div className="admin-form__grid">
          <FormField
            label="Departure day (Phnom Penh)"
            type="date"
            name="date"
            value={date}
            onChange={(event) => isIsoDate(event.target.value) && select({ date: event.target.value })}
          />
          <div>{tripPicker}</div>
        </div>
      </div>
      {missingTrip && (
        <Notice tone="warning" title="Trip not found on this day">
          <p>{`The trip in this link does not leave on ${formatDate(date)}. It may run on another day, or the link may be wrong.`}</p>
          <div className="alert__footer">
            <Link className="button button--secondary button--small" to={paths.adminTripBookings(requestedTrip)}>
              Look up this trip
            </Link>
          </div>
        </Notice>
      )}
      {trip && (
        <div className="card">
          <div className="admin-card-header">
            <h2 className="card__title">{`${trip.route.origin} → ${trip.route.destination}, ${formatTime(
              trip.departureTime,
            )}`}</h2>
            <Link className="button button--secondary button--small" to={paths.adminTripBookings(trip.tripId)}>
              Open trip
            </Link>
          </div>
          <TripBookingsTable bookings={bookings} />
        </div>
      )}
    </section>
  );
}
