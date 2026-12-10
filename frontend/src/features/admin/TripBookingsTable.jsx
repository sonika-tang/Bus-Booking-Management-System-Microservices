import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Loading } from '../../components/Loading.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { formatMoney, formatSeats } from '../../utils/format.js';
import { dayAndTime } from './adminTime.js';

/**
 * Every booking on one trip, as GET /api/bookings/trips/:tripId returns them (newest first, any status).
 * `bookings` is a useAsync result. Passenger name and phone are the copies taken at booking time.
 */
export function TripBookingsTable({ bookings }) {
  if (bookings.loading) return <Loading label="Loading bookings…" />;
  if (bookings.error) return <ErrorMessage error={bookings.error} onRetry={bookings.reload} />;
  if (bookings.data.length === 0) {
    return <EmptyState icon="🎫" title="No bookings yet" description="Nobody has booked this trip." />;
  }
  return (
    <div className="table-scroll">
      <table className="data-table data-table--cards">
        <caption className="visually-hidden">Bookings on this trip</caption>
        <thead>
          <tr>
            <th scope="col">Reference</th>
            <th scope="col">Passenger</th>
            <th scope="col">Phone</th>
            <th scope="col">Seats</th>
            <th scope="col" className="data-table__num">
              Total
            </th>
            <th scope="col">Status</th>
            <th scope="col">Booked</th>
          </tr>
        </thead>
        <tbody>
          {bookings.data.map((booking) => (
            <tr key={booking.bookingId}>
              <th scope="row" data-label="Reference">
                {booking.bookingReference}
              </th>
              <td data-label="Passenger">{booking.passengerName}</td>
              <td data-label="Phone">{booking.passengerPhone}</td>
              <td data-label="Seats">{formatSeats(booking.seatNumbers)}</td>
              <td data-label="Total" className="data-table__num">
                {formatMoney(booking.totalAmount, booking.currency)}
              </td>
              <td data-label="Status">
                <StatusBadge status={booking.status} />
              </td>
              <td data-label="Booked">{dayAndTime(booking.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
