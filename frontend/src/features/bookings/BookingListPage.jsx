import { Link } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { useNow } from '../../hooks/useNow.js';
import { listMyBookings } from '../../api/bookings.js';
import { canContinuePayment } from '../../utils/booking.js';
import { formatDateTime, formatMoney, formatSeats } from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { Loading } from '../../components/Loading.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { EmptyState } from '../../components/EmptyState.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';

/** The signed-in passenger's bookings, newest first (the API returns only their own). */
export function BookingListPage() {
  const bookings = useAsync(() => listMyBookings(), []);
  const now = useNow(15_000);

  let content;
  if (bookings.loading) content = <Loading />;
  else if (bookings.error) content = <ErrorMessage error={bookings.error} onRetry={bookings.reload} />;
  else if (bookings.data.length === 0) {
    content = (
      <EmptyState
        icon="🎫"
        title="No bookings yet"
        description="When you book a trip, it will appear here."
        action={
          <Link className="button" to={paths.tripSearch()}>
            Find a trip
          </Link>
        }
      />
    );
  } else {
    content = (
      <ul className="booking-list">
        {bookings.data.map((booking) => (
          <BookingCard key={booking.bookingId} booking={booking} now={now} />
        ))}
      </ul>
    );
  }

  return (
    <section className="page container">
      <div className="page-header">
        <h1>My bookings</h1>
      </div>
      {content}
    </section>
  );
}

function BookingCard({ booking, now }) {
  const { tripSnapshot: trip } = booking;
  const payable = canContinuePayment(booking, now);

  return (
    <li className="card booking-card" aria-label={booking.bookingReference}>
      <div className="booking-card__top">
        <span className="booking-card__ref">{booking.bookingReference}</span>
        <StatusBadge status={booking.status} />
      </div>
      <p className="booking-card__route">{trip.origin} → {trip.destination}</p>
      <div className="booking-card__meta">
        <span>
          Departure: {formatDateTime(trip.departureTime)}
        </span>
        <span>
          Seats: {formatSeats(booking.seatNumbers)}
        </span>
        <span>
          Total: {formatMoney(booking.totalAmount, booking.currency)}
        </span>
      </div>
      {booking.status === 'PENDING_PAYMENT' && (
        <p className="muted">
          <small>
            {payable ? `Seats held until: ${formatDateTime(booking.holdExpiresAt)}` : 'The seat hold has expired.'}
          </small>
        </p>
      )}
      <div className="actions">
        {payable && (
          <Link className="button button--small" to={paths.payment(booking.bookingId)}>
            Continue payment
          </Link>
        )}
        <Link className="button button--secondary button--small" to={paths.booking(booking.bookingId)}>
          View details
        </Link>
      </div>
    </li>
  );
}
