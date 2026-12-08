import { Link, useParams } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { getBooking } from '../../api/bookings.js';
import { paths } from '../../app/paths.js';
import { Loading } from '../../components/Loading.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { BookingSummary } from '../../components/BookingSummary.jsx';

export function ConfirmationPage() {
  const { bookingId } = useParams();
  const booking = useAsync(() => getBooking(bookingId), [bookingId]);

  if (booking.loading) return <Loading />;
  if (booking.error) {
    return (
      <section className="page container">
        <ErrorMessage error={booking.error} onRetry={booking.reload} />
      </section>
    );
  }

  const { status } = booking.data;
  return (
    <section className="page container">
      <div className="page-header">
        <h1>{status === 'CONFIRMED' ? 'Booking confirmed' : 'This booking is not confirmed'}</h1>
        <StatusBadge status={status} />
      </div>
      {status === 'CONFIRMED' && (
        <Notice tone="success" title={`✓ Booking confirmed`}>
          <p>Your seats are confirmed. Show your booking reference when boarding.</p>
        </Notice>
      )}
      {status === 'PENDING_PAYMENT' && (
        <Notice tone="warning" title="Not confirmed yet">
          <p>This booking is still waiting for payment.</p>
        </Notice>
      )}
      <article className="card">
        <BookingSummary
          booking={booking.data}
          totalLabel={status === 'CONFIRMED' ? 'Amount paid' : 'Total'}
        />
      </article>
      <div className="actions">
        {status === 'PENDING_PAYMENT' && (
          <Link className="button" to={paths.payment(bookingId)}>
            Continue payment
          </Link>
        )}
        <Link className={status === 'PENDING_PAYMENT' ? 'button button--secondary' : 'button'} to={paths.bookings()}>
          My bookings
        </Link>
      </div>
    </section>
  );
}
