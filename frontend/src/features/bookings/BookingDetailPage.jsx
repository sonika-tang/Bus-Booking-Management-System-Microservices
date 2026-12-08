import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { useNow } from '../../hooks/useNow.js';
import { cancelBooking, getBooking } from '../../api/bookings.js';
import { canContinuePayment, canRequestCancel, isPastCancelCutoff } from '../../utils/booking.js';
import { paths } from '../../app/paths.js';
import { Loading } from '../../components/Loading.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { BookingSummary } from '../../components/BookingSummary.jsx';
import { DetailList } from '../../components/DetailList.jsx';
import { CancelBookingDialog } from './CancelBookingDialog.jsx';
import { formatDateTime } from '../../utils/format.js';

export function BookingDetailPage() {
  const { bookingId } = useParams();
  const booking = useAsync(() => getBooking(bookingId), [bookingId]);

  return (
    <section className="page container">
      <p>
        <Link to={paths.bookings()}>← All bookings</Link>
      </p>
      {booking.loading ? (
        <Loading />
      ) : booking.error ? (
        <ErrorMessage error={booking.error} onRetry={booking.reload} />
      ) : (
        <BookingDetail booking={booking.data} onChange={booking.setData} />
      )}
    </section>
  );
}

function BookingDetail({ booking, onChange }) {
  const now = useNow(15_000);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState(null);
  const [cancelled, setCancelled] = useState(false);

  // Re-read the booking from the server so the page shows its current status.
  const refresh = () =>
    getBooking(booking.bookingId).then(onChange, () => {
      /* keep what we have */
    });

  const confirmCancel = async () => {
    setCancelling(true);
    setCancelError(null);
    try {
      onChange(await cancelBooking(booking.bookingId));
      setCancelled(true);
      refresh();
    } catch (error) {
      setCancelError(error); // e.g. 409 BOOKING_NOT_CANCELLABLE: the API's reason is shown as-is
      refresh();
    } finally {
      setCancelling(false);
      setDialogOpen(false);
    }
  };

  const payable = canContinuePayment(booking, now);
  const cancellable = canRequestCancel(booking);

  return (
    <>
      <div className="page-header">
        <h1>{`Booking ${booking.bookingReference}`}</h1>
        <StatusBadge status={booking.status} />
      </div>

      {cancelled && <Notice tone="success">The booking was cancelled. Its seats are available again.</Notice>}
      <ErrorMessage error={cancelError} />

      <div className="two-column">
        <article className="card">
          <BookingSummary booking={booking} />
        </article>
        <aside className="card">
          <DetailList
            items={[
              { label: 'Booked', value: formatDateTime(booking.createdAt) },
              {
                label: 'Seats held until',
                value: booking.status === 'PENDING_PAYMENT' ? formatDateTime(booking.holdExpiresAt) : null,
              },
              { label: 'Confirmed', value: booking.confirmedAt ? formatDateTime(booking.confirmedAt) : null },
              { label: 'Cancelled', value: booking.cancelledAt ? formatDateTime(booking.cancelledAt) : null },
            ]}
          />
          {booking.status === 'PENDING_PAYMENT' && !payable && (
            <Notice tone="warning">The seat hold has expired.</Notice>
          )}
          <div className="actions">
            {payable && (
              <Link className="button button--block" to={paths.payment(booking.bookingId)}>
                Continue payment
              </Link>
            )}
            {cancellable && (
              <button
                type="button"
                className="button button--danger button--block"
                onClick={() => setDialogOpen(true)}
                disabled={cancelling}
              >
                Cancel booking
              </button>
            )}
          </div>
          {cancellable && (
            <p className="muted">
              <small>
                No refund: a cancelled booking is not refunded, even if it was paid.
                {isPastCancelCutoff(booking, now) && ` Paid bookings can be cancelled until 2 hours before departure.`}
              </small>
            </p>
          )}
        </aside>
      </div>

      <CancelBookingDialog
        booking={booking}
        open={dialogOpen}
        busy={cancelling}
        onConfirm={confirmCancel}
        onCancel={() => setDialogOpen(false)}
      />
    </>
  );
}
