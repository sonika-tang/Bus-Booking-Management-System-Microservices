import { Link, Navigate, useParams } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { getBooking } from '../../api/bookings.js';
import { createPayment } from '../../api/payments.js';
import { isApiError } from '../../api/ApiError.js';
import { usePaymentPolling } from './usePaymentPolling.js';
import { useCountdown } from './useCountdown.js';
import { KhqrCard } from './KhqrCard.jsx';
import { MockPayPanel } from './MockPayPanel.jsx';
import { paths } from '../../app/paths.js';
import { Loading } from '../../components/Loading.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { BookingSummary } from '../../components/BookingSummary.jsx';

export function PaymentPage() {
  const { bookingId } = useParams();
  const booking = useAsync(() => getBooking(bookingId), [bookingId]);
  const pending = booking.data?.status === 'PENDING_PAYMENT';
  const payment = useAsync(() => (pending ? createPayment(bookingId) : Promise.resolve(null)), [bookingId, pending]);

  if (booking.loading) return <Loading />;
  if (booking.error) {
    return (
      <section className="page container">
        <ErrorMessage error={booking.error} onRetry={booking.reload} />
      </section>
    );
  }
  if (booking.data.status === 'CONFIRMED') return <Navigate to={paths.confirmation(bookingId)} replace />;

  const notPayable = !pending || isApiError(payment.error, 'BOOKING_NOT_PAYABLE');

  return (
    <section className="page container">
      <div className="page-header">
        <h1>Pay with KHQR</h1>
      </div>
      <div className="two-column">
        <article className="card">
          {notPayable ? (
            <NotPayable bookingId={bookingId} message={payment.error?.message} />
          ) : payment.loading ? (
            <Loading label="Preparing your KHQR…" />
          ) : payment.error ? (
            <ErrorMessage error={payment.error} onRetry={payment.reload} />
          ) : (
            <PaymentStatus bookingId={bookingId} payment={payment.data} onRetry={payment.reload} />
          )}
        </article>
        <aside className="card">
          <BookingSummary booking={booking.data} />
        </aside>
      </div>
    </section>
  );
}

function NotPayable({ bookingId, message }) {
  return (
    <>
      <Notice tone="warning" title="This booking can no longer be paid">
        <p>{message ?? 'The seat hold has expired or the booking was cancelled.'}</p>
      </Notice>
      <NextSteps bookingId={bookingId} />
    </>
  );
}

function NextSteps({ bookingId }) {
  return (
    <div className="actions">
      <Link className="button" to={paths.tripSearch()}>
        Search trips again
      </Link>
      <Link className="button button--secondary" to={paths.booking(bookingId)}>
        View booking
      </Link>
    </div>
  );
}

function PaymentStatus({ bookingId, payment: created, onRetry }) {
  const polling = usePaymentPolling(created);
  const remainingMs = useCountdown(polling.payment.expiresAt);

  switch (polling.phase) {
    case 'confirmed':
      return <Navigate to={paths.confirmation(bookingId)} replace />;
    case 'confirming':
      return (
        <Notice tone="success" title="Payment received">
          <p>We are confirming your booking…</p>
        </Notice>
      );
    case 'paidUnconfirmed':
      return (
        <>
          <Notice tone="warning" title="Payment received">
            <p>Your payment was received but the booking is not confirmed yet. Check My bookings in a moment; do not pay again.</p>
          </Notice>
          <div className="actions">
            <Link className="button" to={paths.booking(bookingId)}>
              View booking
            </Link>
          </div>
        </>
      );
    case 'failed':
      return (
        <>
          <Notice tone="warning" title="The payment failed">
            <p>The bank reported a failed or mismatched payment. No booking was confirmed.</p>
          </Notice>
          <div className="actions">
            <button type="button" className="button" onClick={onRetry}>
              Generate a new QR
            </button>
          </div>
        </>
      );
    case 'expired':
      return (
        <>
          <Notice tone="warning" title="The payment time has run out">
            <p>This QR can no longer be paid and your seats have been released. Please book again.</p>
          </Notice>
          <NextSteps bookingId={bookingId} />
        </>
      );
    case 'error':
      return <ErrorMessage error={polling.error} />;
    default: {
      const qrLive = remainingMs > 0;
      return (
        <>
          {qrLive ? (
            <KhqrCard payment={polling.payment} remainingMs={remainingMs} />
          ) : (
            <Loading label="The QR has expired. Checking the final status…" />
          )}
          {qrLive && (
            <p className="muted" role="status">
              <Loading inline label="Waiting for your payment. We check the status every 5 seconds." />
            </p>
          )}
          {polling.transientError && <Notice tone="warning">Could not check the payment status. Retrying…</Notice>}
          {qrLive && <MockPayPanel payment={polling.payment} onPaid={polling.checkNow} />}
        </>
      );
    }
  }
}
