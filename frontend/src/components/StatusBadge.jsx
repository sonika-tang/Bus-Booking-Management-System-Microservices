// Colours and labels from the Domnaer design system. The same code can mean different things
// (CANCELLED is grey for a booking, red for a trip), so each kind of status has its own table.
// Status colour always comes with a word, so colour is never the only signal.
const STYLES = {
  booking: {
    PENDING_PAYMENT: ['warning', 'Pending payment'],
    CONFIRMED: ['success', 'Confirmed'],
    CANCELLED: ['neutral', 'Cancelled'],
    EXPIRED: ['danger', 'Expired'],
  },
  payment: {
    PENDING: ['info', 'Waiting for payment'],
    PAID: ['success', 'Paid'],
    FAILED: ['danger', 'Failed'],
    EXPIRED: ['neutral', 'Expired'],
  },
  trip: {
    SCHEDULED: ['info', 'Scheduled'],
    DEPARTED: ['neutral', 'Departed'],
    CANCELLED: ['danger', 'Cancelled'],
  },
};

/** A booking (default), payment or trip status as returned by the API. Booking badges start with a dot. */
export function StatusBadge({ status, kind = 'booking' }) {
  const [tone, label] = STYLES[kind]?.[status] ?? ['neutral', status];
  return (
    <span className={`badge badge--${tone}`} data-status={status}>
      {kind === 'booking' && <span aria-hidden="true">●</span>}
      {label}
    </span>
  );
}
