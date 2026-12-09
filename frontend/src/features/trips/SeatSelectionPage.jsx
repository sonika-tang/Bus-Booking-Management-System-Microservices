import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { getTrip } from '../../api/schedule.js';
import { getAvailability } from '../../api/bookings.js';
import { isApiError } from '../../api/ApiError.js';
import { paths } from '../../app/paths.js';
import { Loading } from '../../components/Loading.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { EmptyState } from '../../components/EmptyState.jsx';
import { Notice } from '../../components/Notice.jsx';
import { Icon } from '../../components/Icon.jsx';
import { MAX_SEATS } from '../../utils/booking.js';
import {
  arrivalDayOffset,
  formatDate,
  formatDuration,
  formatSeats,
  formatTime,
  phnomPenhDate,
} from '../../utils/format.js';
import { buildSeatLayout } from './seatLayout.js';
import { busType, isBookable } from './tripSearch.js';
import { SeatLegend, SeatMap } from './SeatMap.jsx';
import { SeatSummary } from './SeatSummary.jsx';

/**
 * /trips/:tripId: public seat selection. `?conflict=14,15` is set by checkout after a
 * 409 SEAT_CONFLICT; arriving here always loads fresh availability, so those seats show as booked.
 */
export function SeatSelectionPage() {
  const { tripId } = useParams();
  const [searchParams] = useSearchParams();
  const conflict = searchParams.get('conflict');
  return <SeatSelection key={tripId} tripId={tripId} conflict={conflict} />;
}

function SeatSelection({ tripId, conflict }) {
  // Two independent requests: a seat-map failure must not hide the trip, and vice versa.
  const trip = useAsync(() => getTrip(tripId), [tripId]);
  const availability = useAsync(() => getAvailability(tripId), [tripId]);

  // Only seat numbers from the link are repeated on screen; anything else gets the general wording.
  const takenSeats = conflict?.split(',').filter((seat) => /^\d{1,2}$/.test(seat)) ?? [];
  const conflictNotice = conflict !== null && (
    <Notice tone="warning">
      {takenSeats.length > 0
        ? `Seats ${formatSeats(takenSeats)} were just taken by another passenger. Please choose different seats.`
        : 'Some of your seats were just taken by another passenger. Please choose again.'}
    </Notice>
  );

  if (trip.loading) {
    return (
      <section className="page page--wide container seat-page">
        {conflictNotice}
        <Loading label="Loading trip…" />
      </section>
    );
  }

  if (trip.error) {
    const notFound = isApiError(trip.error, 'NOT_FOUND');
    return (
      <section className="page page--wide container seat-page">
        <div className="page-header">
          <h1>Choose your seats</h1>
        </div>
        {notFound ? (
          <div className="card">
            <EmptyState
              icon={<Icon name="notFound" size={24} />}
              title="Trip not found"
              description="This trip does not exist or is no longer listed. Search again to find another bus."
              action={
                <Link className="button" to={paths.tripSearch()}>
                  Find a trip
                </Link>
              }
            />
          </div>
        ) : (
          <ErrorMessage error={trip.error} title="We couldn't load this trip" onRetry={trip.reload} />
        )}
      </section>
    );
  }

  return <SeatPicker trip={trip.data} availability={availability} conflictNotice={conflictNotice} />;
}

function SeatPicker({ trip, availability, conflictNotice }) {
  const [selected, setSelected] = useState([]);
  const bookable = isBookable(trip);
  const backToResults = paths.tripSearch({
    origin: trip.route.origin,
    destination: trip.route.destination,
    date: phnomPenhDate(trip.departureTime),
  });

  // Booking's answer decides: only seats it lists as available can be picked.
  const seats = availability.data;
  const available = new Set(Array.isArray(seats?.availableSeats) ? seats.availableSeats : []);
  const rows = seats ? buildSeatLayout(seats.seatCapacity) : [];
  const atMax = selected.length >= MAX_SEATS;

  const toggle = (seat) =>
    setSelected((current) => {
      if (current.includes(seat)) return current.filter((item) => item !== seat);
      if (!available.has(seat) || current.length >= MAX_SEATS) return current;
      return [...current, seat].sort((a, b) => a - b);
    });
  const remove = (seat) => setSelected((current) => current.filter((item) => item !== seat));

  return (
    <section className="page page--wide container seat-page">
      {conflictNotice}
      <div className="seat-page__top">
        <Link to={backToResults} className="seat-page__back">
          <span aria-hidden="true">←</span> Back to results
        </Link>
      </div>

      <div className="seat-page__layout">
        <TripFacts trip={trip} />

        <div className="card seat-card">
          <div className="seat-card__header">
            <div>
              <h1 className="seat-card__title">Choose your seats</h1>
              <p className="muted seat-card__subtitle">
                {`Tap a seat to select it. You can choose up to ${MAX_SEATS} seats.`}
              </p>
            </div>
            {bookable && rows.length > 0 && <SeatLegend />}
          </div>

          {!bookable ? (
            <Notice tone="warning" title="This trip can no longer be booked">
              <p>
                It has been cancelled or has already left. <Link to={backToResults}>See other trips on this route</Link>
                .
              </p>
            </Notice>
          ) : availability.loading ? (
            <Loading label="Checking which seats are free…" />
          ) : availability.error ? (
            <ErrorMessage error={availability.error} title="We couldn't load the seats" onRetry={availability.reload} />
          ) : rows.length === 0 ? (
            <Notice tone="warning" title="We can't show the seat map for this bus">
              <p>Please choose another trip, or try again later.</p>
            </Notice>
          ) : (
            <>
              {available.size === 0 && (
                <Notice tone="warning" title="This trip is sold out">
                  <p>
                    Every seat is booked or held by other passengers. <Link to={backToResults}>See other trips</Link>.
                  </p>
                </Notice>
              )}
              {atMax && (
                <Notice tone="warning">
                  {`You can book up to ${MAX_SEATS} seats at a time. Remove a seat to choose another.`}
                </Notice>
              )}
              <SeatMap rows={rows} available={available} selected={selected} atMax={atMax} onToggle={toggle} />
              <p className="seat-card__note">
                Seats are numbered from the front. Booked seats are held or paid for by other passengers.
              </p>
            </>
          )}
        </div>

        <SeatSummary trip={trip} selected={selected} onRemove={remove} canContinue={bookable && !availability.error} />
      </div>
    </section>
  );
}

function TripFacts({ trip }) {
  const { route, bus } = trip;
  const duration = formatDuration(trip.departureTime, trip.arrivalTime);
  const nextDay = arrivalDayOffset(trip.departureTime, trip.arrivalTime);
  const times = trip.arrivalTime
    ? `${formatTime(trip.departureTime)} → ${formatTime(trip.arrivalTime)}${nextDay > 0 ? ` (+${nextDay})` : ''}`
    : `${formatTime(trip.departureTime)} departure`;

  return (
    <section className="card trip-facts" aria-label="Trip details">
      <dl className="trip-facts__list">
        <div>
          <dt>Route</dt>
          <dd>{`${route.origin} → ${route.destination}`}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{formatDate(trip.departureTime)}</dd>
        </div>
        <div>
          <dt>Departure → arrival</dt>
          <dd>
            {times}
            {duration && <span className="trip-facts__extra">{` · ${duration}`}</span>}
          </dd>
        </div>
        <div>
          <dt>Bus</dt>
          <dd>
            {bus.name}
            <span className="trip-facts__sub">
              {`${bus.plateNumber} · ${busType(bus.seatCapacity)} · ${bus.seatCapacity} seats`}
            </span>
          </dd>
        </div>
      </dl>
    </section>
  );
}
