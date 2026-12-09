import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getTrip } from '../../api/schedule.js';
import { listTripBookings } from '../../api/bookings.js';
import { isApiError } from '../../api/ApiError.js';
import { useAsync } from '../../hooks/useAsync.js';
import { DetailList } from '../../components/DetailList.jsx';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Loading } from '../../components/Loading.jsx';
import { Notice } from '../../components/Notice.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { formatMoney, phnomPenhDate } from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { CancelTripDialog } from './CancelTripDialog.jsx';
import { confirmedSeats } from './bookingCounts.js';
import { dayAndTime } from './adminTime.js';
import { TripBookingsTable } from './TripBookingsTable.jsx';

/**
 * One trip and every booking on it. The trip is loaded first (Schedule, any status), because Booking
 * answers [] for a trip that does not exist: only a trip that exists gets a booking list.
 */
export function TripBookingsPage() {
  const { tripId } = useParams();
  const trip = useAsync(() => getTrip(tripId), [tripId]);
  const tripFound = Boolean(trip.data);
  const bookings = useAsync(() => (tripFound ? listTripBookings(tripId) : Promise.resolve(null)), [tripId, tripFound]);
  const [cancelling, setCancelling] = useState(false);
  const [justCancelled, setJustCancelled] = useState(false);
  const closeDialog = useCallback(() => setCancelling(false), []);

  const back = (
    <Link
      className="button button--secondary"
      to={paths.adminTrips(trip.data ? { date: phnomPenhDate(trip.data.departureTime) } : {})}
    >
      Back to trips
    </Link>
  );

  if (trip.loading) {
    return (
      <section className="page">
        <Loading label="Loading trip…" />
      </section>
    );
  }
  if (trip.error) {
    const notFound = isApiError(trip.error, 'NOT_FOUND');
    return (
      <section className="page">
        <div className="page-header">
          <h1>{notFound ? 'Trip not found' : 'Trip'}</h1>
          {back}
        </div>
        {notFound ? (
          <EmptyState title="This trip does not exist" description="Check the link, or pick a trip from the list." />
        ) : (
          <ErrorMessage error={trip.error} onRetry={trip.reload} />
        )}
      </section>
    );
  }

  const current = trip.data;

  return (
    <section className="page">
      <div className="page-header">
        <h1>{`${current.route.origin} → ${current.route.destination}`}</h1>
        {back}
      </div>
      {justCancelled && <Notice tone="success">Trip cancelled. It can no longer be booked.</Notice>}
      <div className="card">
        <div className="admin-card-header">
          <h2 className="card__title">Trip</h2>
          <StatusBadge kind="trip" status={current.status} />
        </div>
        <DetailList
          items={[
            { label: 'Departure', value: dayAndTime(current.departureTime) },
            { label: 'Arrival', value: current.arrivalTime ? dayAndTime(current.arrivalTime) : '—' },
            { label: 'Bus', value: `${current.bus.name} (${current.bus.plateNumber})` },
            { label: 'Fare', value: formatMoney(current.fare, current.currency) },
            {
              label: 'Confirmed seats',
              value: bookings.data ? `${confirmedSeats(bookings.data)} of ${current.bus.seatCapacity}` : '—',
            },
          ]}
        />
        {current.status === 'SCHEDULED' && (
          <div className="actions">
            {/* Design rule: the red destructive button appears only inside the confirmation dialog. */}
            <button type="button" className="button button--secondary" onClick={() => setCancelling(true)}>
              Cancel trip
            </button>
          </div>
        )}
      </div>
      <div className="card">
        <h2 className="card__title">Bookings</h2>
        <TripBookingsTable bookings={bookings} />
      </div>
      {cancelling && (
        <CancelTripDialog
          trip={current}
          onClose={closeDialog}
          onCancelled={(updated) => {
            setCancelling(false);
            setJustCancelled(true);
            trip.setData(updated);
          }}
        />
      )}
    </section>
  );
}
