import { Link } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { getAvailability } from '../../api/bookings.js';
import { paths } from '../../app/paths.js';
import { arrivalDayOffset, formatDuration, formatMoney, formatTime } from '../../utils/format.js';
import { busType, FEW_SEATS_LEFT, seatsLeftLabel } from './tripSearch.js';

export function TripCard({ trip }) {
  const availability = useAsync(() => getAvailability(trip.tripId), [trip.tripId]);
  const free = Array.isArray(availability.data?.availableSeats) ? availability.data.availableSeats.length : null;
  const soldOut = free === 0;

  const { origin, destination } = trip.route;
  const departs = formatTime(trip.departureTime);
  const duration = formatDuration(trip.departureTime, trip.arrivalTime);
  const nextDay = arrivalDayOffset(trip.departureTime, trip.arrivalTime);

  return (
    <article
      className={soldOut ? 'card trip-card trip-card--sold-out' : 'card trip-card'}
      aria-label={`${departs} ${origin} to ${destination}, ${trip.bus.name}`}
    >
      <div className="trip-card__details">
        <div className="trip-card__journey">
          <div className="trip-card__stop">
            <span className="trip-card__time">{departs}</span>
            <span className="trip-card__place">{origin}</span>
          </div>
          <div className="trip-card__line">{duration && <span>{duration}</span>}</div>
          <div className="trip-card__stop trip-card__stop--end">
            {trip.arrivalTime ? (
              <span className="trip-card__time">
                {formatTime(trip.arrivalTime)}
                {nextDay > 0 && (
                  <sup className="trip-card__next-day" title="Arrives the next day">
                    {`+${nextDay}`}
                    <span className="visually-hidden">
                      {nextDay === 1 ? ' (next day)' : ` (${nextDay} days later)`}
                    </span>
                  </sup>
                )}
              </span>
            ) : (
              <span className="trip-card__time trip-card__time--unknown">Arrival time not listed</span>
            )}
            <span className="trip-card__place">{destination}</span>
          </div>
        </div>
        <p className="trip-card__meta">
          <span className="trip-card__bus">{trip.bus.name}</span>
          <span>{`${busType(trip.bus.seatCapacity)} · ${trip.bus.seatCapacity} seats`}</span>
          <SeatsLeft availability={availability} free={free} />
        </p>
      </div>

      <div className="trip-card__offer">
        <div className="trip-card__price">
          <span className="trip-card__fare">{formatMoney(trip.fare, trip.currency)}</span>
          <span className="trip-card__per">per seat</span>
        </div>
        {soldOut ? (
          <span className="trip-card__sold-out">Sold out</span>
        ) : (
          <Link className="button" to={paths.seatSelection(trip.tripId)}>
            Select seats
            <span className="visually-hidden">{` for the ${departs} trip`}</span>
          </Link>
        )}
      </div>
    </article>
  );
}

function SeatsLeft({ availability, free }) {
  if (availability.loading) return <span className="trip-card__seats">Checking seats…</span>;
  // Availability failed: the trip stays listed and bookable; the seat page asks again.
  if (free === null) return <span className="trip-card__seats">Seats left unavailable</span>;
  const tone = free === 0 ? 'none' : free <= FEW_SEATS_LEFT ? 'few' : 'plenty';
  return <span className={`trip-card__seats trip-card__seats--${tone}`}>{seatsLeftLabel(free)}</span>;
}
