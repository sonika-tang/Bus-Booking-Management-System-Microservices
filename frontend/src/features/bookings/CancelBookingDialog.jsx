import { ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { Notice } from '../../components/Notice.jsx';

/** Asks before cancelling; nothing is sent until the passenger confirms. Always shows the no-refund rule. */
export function CancelBookingDialog({ booking, open, busy, onConfirm, onCancel }) {
  return (
    <ConfirmDialog
      open={open}
      busy={busy}
      title="Cancel this booking?"
      confirmLabel="Yes, cancel booking"
      cancelLabel="Keep booking"
      busyLabel="Cancelling…"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>{`Booking ${booking.bookingReference} will be cancelled and its seats released for other passengers.`}</p>
      <Notice tone="warning" role="note">
        No refund: a cancelled booking is not refunded, even if it was paid.
      </Notice>
    </ConfirmDialog>
  );
}
