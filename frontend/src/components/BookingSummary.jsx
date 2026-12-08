import { DetailList } from './DetailList.jsx';
import { SeatList } from './SeatList.jsx';
import { formatDateTime, formatMoney } from '../utils/format.js';

/** Trip, seats, passenger and total of a Booking (uses the booking's own snapshot). */
export function BookingSummary({ booking, totalLabel }) {
  const { tripSnapshot: trip } = booking;
  return (
    <>
      <p className="booking-card__route">{trip.origin} → {trip.destination}</p>
      <DetailList
        items={[
          { label: 'Booking reference', value: <span className="reference">{booking.bookingReference}</span> },
          { label: 'Departure', value: formatDateTime(trip.departureTime) },
          { label: 'Bus', value: trip.busName },
          { label: 'Seats', value: <SeatList seats={booking.seatNumbers} /> },
          { label: 'Passenger', value: booking.passengerName },
          { label: 'Phone', value: booking.passengerPhone },
        ]}
      />
      <div className="total-row">
        <span>{totalLabel ?? 'Total'}</span>
        <span>{formatMoney(booking.totalAmount, booking.currency)}</span>
      </div>
    </>
  );
}
