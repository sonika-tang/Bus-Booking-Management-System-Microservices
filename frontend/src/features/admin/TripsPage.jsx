import { useCallback, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { listTripsByDate } from '../../api/schedule.js';
import { useAsync } from '../../hooks/useAsync.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { FormField } from '../../components/FormField.jsx';
import { Loading } from '../../components/Loading.jsx';
import { Notice } from '../../components/Notice.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import {
  arrivalDayOffset,
  formatDate,
  formatMoney,
  formatTime,
  isIsoDate,
  todayInPhnomPenh,
} from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { CancelTripDialog } from './CancelTripDialog.jsx';
import { shiftDay } from './adminTime.js';

/** Arrival time, with "+1" when the trip arrives on a later Phnom Penh day (design rule). */
function arrival(trip) {
  if (!trip.arrivalTime) return '—';
  const days = arrivalDayOffset(trip.departureTime, trip.arrivalTime);
  return days > 0 ? `${formatTime(trip.arrivalTime)} +${days}` : formatTime(trip.arrivalTime);
}

/** Every trip leaving on one Phnom Penh day (?date=YYYY-MM-DD, default today), any status. */
export function TripsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const requested = searchParams.get('date');
  const date = isIsoDate(requested) ? requested : todayInPhnomPenh();
  const trips = useAsync(() => listTripsByDate(date), [date]);
  const [cancelling, setCancelling] = useState(null);
  const [cancelled, setCancelled] = useState(null);
  const created = location.state?.createdTrip;

  const showDate = (next) => {
    if (!isIsoDate(next)) return;
    setCancelled(null);
    setSearchParams({ date: next });
  };

  const closeDialog = useCallback(() => setCancelling(null), []);
  const onCancelled = (trip) => {
    setCancelling(null);
    setCancelled(trip);
    trips.setData(trips.data.map((item) => (item.tripId === trip.tripId ? trip : item)));
  };

  let list;
  if (trips.loading) list = <Loading label="Loading trips…" />;
  else if (trips.error) list = <ErrorMessage error={trips.error} onRetry={trips.reload} />;
  else if (trips.data.length === 0) {
    list = (
      <EmptyState
        title="No trips on this day"
        description={`Nothing leaves on ${formatDate(date)}.`}
        action={
          // Secondary: the page's one primary button is "New trip" in the header (design rule).
          <Link className="button button--secondary" to={paths.adminNewTrip()}>
            Create a trip
          </Link>
        }
      />
    );
  } else {
    list = (
      <div className="table-scroll">
        <table className="data-table data-table--cards">
          <caption className="visually-hidden">{`Trips on ${formatDate(date)}`}</caption>
          <thead>
            <tr>
              <th scope="col">Departs</th>
              <th scope="col">Arrives</th>
              <th scope="col">Route</th>
              <th scope="col">Bus</th>
              <th scope="col" className="data-table__num">
                Fare
              </th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {trips.data.map((trip) => {
              const label = `${trip.route.origin} → ${trip.route.destination} at ${formatTime(trip.departureTime)}`;
              return (
                <tr key={trip.tripId} aria-label={label}>
                  <td data-label="Departs">
                    <strong>{formatTime(trip.departureTime)}</strong>
                  </td>
                  <td data-label="Arrives">{arrival(trip)}</td>
                  <td data-label="Route">{`${trip.route.origin} → ${trip.route.destination}`}</td>
                  <td data-label="Bus">{trip.bus.name}</td>
                  <td data-label="Fare" className="data-table__num">
                    {formatMoney(trip.fare, trip.currency)}
                  </td>
                  <td data-label="Status">
                    <StatusBadge kind="trip" status={trip.status} />
                  </td>
                  <td className="data-table__cell--actions">
                    <div className="data-table__actions">
                      <Link
                        className="button button--secondary button--small"
                        to={paths.adminTripBookings(trip.tripId)}
                      >
                        Bookings
                      </Link>
                      {trip.status === 'SCHEDULED' && (
                        <button
                          type="button"
                          className="button button--ghost button--small"
                          aria-label={`Cancel trip ${label}`}
                          onClick={() => setCancelling(trip)}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="page">
      <div className="page-header">
        <h1>Trips &amp; schedules</h1>
        <Link className="button" to={paths.adminNewTrip()}>
          New trip
        </Link>
      </div>
      {created && !cancelled && (
        <Notice tone="success">
          {`Trip created: ${created.route.origin} → ${created.route.destination}, ${formatDate(
            created.departureTime,
          )} at ${formatTime(created.departureTime)}. Passengers can now find it in search.`}
        </Notice>
      )}
      {cancelled && (
        <Notice tone="success">
          {`Trip cancelled: ${cancelled.route.origin} → ${cancelled.route.destination} at ${formatTime(
            cancelled.departureTime,
          )}. It can no longer be booked.`}
        </Notice>
      )}
      <div className="card">
        <div className="admin-toolbar">
          <FormField
            label="Departure day (Phnom Penh)"
            type="date"
            name="date"
            value={date}
            onChange={(event) => showDate(event.target.value)}
          />
          <div className="admin-toolbar__buttons">
            <button type="button" className="button button--secondary" onClick={() => showDate(shiftDay(date, -1))}>
              Previous day
            </button>
            <button type="button" className="button button--secondary" onClick={() => showDate(todayInPhnomPenh())}>
              Today
            </button>
            <button type="button" className="button button--secondary" onClick={() => showDate(shiftDay(date, 1))}>
              Next day
            </button>
          </div>
        </div>
        <h2 className="card__title">{formatDate(date)}</h2>
        {list}
      </div>
      {cancelling && <CancelTripDialog trip={cancelling} onClose={closeDialog} onCancelled={onCancelled} />}
    </section>
  );
}
