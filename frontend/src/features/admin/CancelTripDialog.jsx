import { useState } from 'react';
import { cancelTrip } from '../../api/schedule.js';
import { listTripBookings } from '../../api/bookings.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useNow } from '../../hooks/useNow.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Loading } from '../../components/Loading.jsx';
import { Notice } from '../../components/Notice.jsx';
import { formatDate, formatTime } from '../../utils/format.js';
import { countActiveBookings } from './bookingCounts.js';

const plural = (count, word) => `${count} ${count === 1 ? word : `${word}s`}`;
const summary = ({ bookings, seats }, kind) => `${plural(bookings, `${kind} booking`)} (${plural(seats, 'seat')})`;

/**
 * Asks before cancelling a SCHEDULED trip. Cancelling changes only the trip: under the current backend
 * its bookings stay as they are, and an unpaid booking whose hold is still running can even be paid
 * after the cancellation. The dialog says so, with counts, before anything is sent.
 * `onClose` must be stable (useCallback): the dialog's Escape handler depends on it.
 */
export function CancelTripDialog({ trip, onClose, onCancelled }) {
  const bookings = useAsync(() => listTripBookings(trip.tripId), [trip.tripId]);
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const { confirmed, unpaid } = countActiveBookings(bookings.data ?? [], now);

  const onConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      onCancelled(await cancelTrip(trip.tripId));
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  let bookingNote;
  if (bookings.loading) bookingNote = <Loading inline label="Checking bookings on this trip…" />;
  else if (bookings.error) {
    // Never suggest the trip is empty when the check failed.
    bookingNote = (
      <Notice tone="warning" role="note" title="Bookings could not be checked">
        <p>
          It is not known whether passengers have confirmed or unpaid bookings on this trip. Cancelling does not change
          them.
        </p>
        <div className="alert__footer">
          <button type="button" className="button button--secondary button--small" onClick={bookings.reload}>
            Check again
          </button>
        </div>
      </Notice>
    );
  } else if (confirmed.bookings || unpaid.bookings) {
    bookingNote = (
      <Notice tone="warning" role="note" title="Bookings on this trip are not changed">
        <ul className="alert__list">
          {confirmed.bookings > 0 && (
            <li>
              {`${summary(confirmed, 'confirmed')} will stay confirmed. ${
                confirmed.bookings === 1 ? 'It is' : 'They are'
              } not cancelled or refunded.`}
            </li>
          )}
          {unpaid.bookings > 0 && (
            <li>{`${summary(unpaid, 'unpaid')} can still be paid after the trip is cancelled.`}</li>
          )}
        </ul>
        <p>These bookings may need to be handled manually.</p>
      </Notice>
    );
  } else bookingNote = <p className="muted">There are no active bookings on this trip.</p>;

  return (
    <ConfirmDialog
      open
      busy={busy}
      title="Cancel this trip?"
      confirmLabel="Yes, cancel trip"
      cancelLabel="Keep trip"
      busyLabel="Cancelling…"
      onConfirm={onConfirm}
      onCancel={onClose}
    >
      <p>
        {`${trip.route.origin} → ${trip.route.destination}, ${formatDate(trip.departureTime)} at ${formatTime(
          trip.departureTime,
        )}, will be cancelled. Passengers can no longer find or book it. This cannot be undone.`}
      </p>
      {bookingNote}
      <ErrorMessage error={error} />
    </ConfirmDialog>
  );
}
