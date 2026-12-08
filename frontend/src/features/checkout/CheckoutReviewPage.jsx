import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { getTrip } from '../../api/schedule.js';
import { createBooking, getAvailability } from '../../api/bookings.js';
import { isApiError } from '../../api/ApiError.js';
import { parseCheckoutParams } from './checkoutParams.js';
import { paths } from '../../app/paths.js';
import { Loading } from '../../components/Loading.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { EmptyState } from '../../components/EmptyState.jsx';
import { Notice } from '../../components/Notice.jsx';
import { DetailList } from '../../components/DetailList.jsx';
import { SeatList } from '../../components/SeatList.jsx';
import { formatDateTime, formatMoney } from '../../utils/format.js';

export function CheckoutReviewPage() {
  const [searchParams] = useSearchParams();
  const selection = parseCheckoutParams(searchParams);

  if (!selection) {
    return (
      <section className="page container">
        <EmptyState
          title="No seats selected"
          description="Choose a trip and 1 to 5 seats before checking out."
          action={
            <Link className="button" to={paths.tripSearch()}>
              Find a trip
            </Link>
          }
        />
      </section>
    );
  }
  return <Review key={`${selection.tripId}:${selection.seatNumbers}`} {...selection} />;
}

function Review({ tripId, seatNumbers }) {
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const details = useAsync(() => Promise.all([getTrip(tripId), getAvailability(tripId)]), [tripId]);

  if (details.loading) return <Loading />;
  if (details.error) {
    return (
      <section className="page container">
        <ErrorMessage error={details.error} onRetry={details.reload} />
      </section>
    );
  }

  const [trip, availability] = details.data;
  const taken = seatNumbers.filter((seat) => availability.unavailableSeats.includes(seat));
  const outOfRange = seatNumbers.filter((seat) => seat > availability.seatCapacity);
  const bookable = trip.status === 'SCHEDULED';
  const canConfirm = bookable && taken.length === 0 && outOfRange.length === 0 && !submitting;

  const confirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const booking = await createBooking({ tripId, seatNumbers });
      navigate(paths.payment(booking.bookingId), { replace: true });
    } catch (caught) {
      if (isApiError(caught, 'SEAT_CONFLICT')) {
        const conflict = caught.details?.unavailableSeats ?? [];
        navigate(paths.seatSelection(tripId, { conflict }), { replace: true });
        return;
      }
      setError(caught);
      setSubmitting(false);
    }
  };

  return (
    <section className="page container">
      <div className="page-header">
        <h1>Review your booking</h1>
      </div>
      <ErrorMessage error={error} />
      {!bookable && <Notice tone="warning">This trip is not open for booking.</Notice>}
      {taken.length > 0 && <Notice tone="warning">{`Seats ${taken.join(', ')} are no longer available.`}</Notice>}
      {outOfRange.length > 0 && (
        <Notice tone="warning">{`Seats ${outOfRange.join(', ')} are no longer available.`}</Notice>
      )}

      <div className="two-column">
        <article className="card">
          <h2 className="card__title">{trip.route.origin} → {trip.route.destination}</h2>
          <DetailList
            items={[
              { label: 'Departure', value: formatDateTime(trip.departureTime) },
              { label: 'Arrival', value: trip.arrivalTime ? formatDateTime(trip.arrivalTime) : null },
              { label: 'Bus', value: `${trip.bus.name} · ${trip.bus.plateNumber}` },
              { label: 'Seats', value: <SeatList seats={seatNumbers} taken={taken} /> },
            ]}
          />
        </article>

        <aside className="card">
          <DetailList
            items={[
              { label: 'Fare per seat', value: formatMoney(trip.fare, trip.currency) },
              { label: 'Seats', value: `× ${seatNumbers.length}` },
            ]}
          />
          <div className="total-row">
            <span>Estimated total</span>
            <span>{formatMoney(trip.fare * seatNumbers.length, trip.currency)}</span>
          </div>
          <p className="muted">
            <small>The final amount is calculated by the server when the booking is created.</small>
          </p>
          <p className="muted">
            <small>Your seats are held for 5 minutes while you pay.</small>
          </p>
          <div className="actions">
            <button type="button" className="button button--block" onClick={confirm} disabled={!canConfirm}>
              {submitting ? 'Reserving your seats…' : 'Confirm and continue to payment'}
            </button>
            <Link className="button button--secondary button--block" to={paths.seatSelection(tripId)}>
              Change seats
            </Link>
          </div>
        </aside>
      </div>
    </section>
  );
}
