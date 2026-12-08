const TONES = {
  CONFIRMED: 'success',
  PAID: 'success',
  SCHEDULED: 'success',
  PENDING_PAYMENT: 'warning',
  PENDING: 'warning',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
  FAILED: 'danger',
};

const LABELS = {
  PENDING_PAYMENT: 'Awaiting payment',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  PENDING: 'Pending',
  PAID: 'Paid',
  FAILED: 'Failed',
  SCHEDULED: 'Scheduled',
};

/** Booking, payment or trip status as returned by the API. */
export function StatusBadge({ status }) {
  return (
    <span className={`badge badge--${TONES[status] ?? 'neutral'}`} data-status={status}>
      {LABELS[status] ?? status}
    </span>
  );
}
