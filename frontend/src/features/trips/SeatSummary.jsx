import { Link } from 'react-router';
import { Icon } from '../../components/Icon.jsx';
import { paths } from '../../app/paths.js';
import { formatMoney, formatSeats } from '../../utils/format.js';

export function SeatSummary({ trip, selected, onRemove, canContinue }) {
  const count = selected.length;
  const total = formatMoney(trip.fare * count, trip.currency);

  return (
    <aside className="card seat-summary" aria-labelledby="seat-summary-title">
      <h2 id="seat-summary-title" className="seat-summary__title">
        Your seats
      </h2>
      <div className="seat-summary__body">
        {count === 0 ? (
          <p className="muted seat-summary__empty">No seats selected yet.</p>
        ) : (
          <ul className="seat-pills" aria-label="Selected seats">
            {selected.map((seat) => (
              <li key={seat} className="seat-pill">
                {`Seat ${seat}`}
                <button
                  type="button"
                  className="seat-pill__remove"
                  aria-label={`Remove seat ${seat}`}
                  onClick={() => onRemove(seat)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <p className="seat-summary__fare">
          <span>{`${formatMoney(trip.fare, trip.currency)} × ${count}`}</span>
          <span>{total}</span>
        </p>

        <div className="seat-summary__bar">
          <div className="seat-summary__due">
            <span className="seat-summary__label">Total price</span>
            <span className="seat-summary__picked" aria-hidden="true">
              {count > 0 ? `Seats ${formatSeats(selected)}` : 'No seats selected'}
            </span>
            <span className="seat-summary__amount">{total}</span>
          </div>
          {count > 0 && canContinue ? (
            <Link className="button button--large seat-summary__continue" to={paths.checkout(trip.tripId, selected)}>
              Continue
            </Link>
          ) : (
            <button type="button" className="button button--large seat-summary__continue" disabled>
              Continue
            </button>
          )}
        </div>

        {count === 0 && <p className="seat-summary__hint">Select at least one seat to continue.</p>}
        <p className="seat-summary__note">
          <Icon name="clock" size={16} />
          Seats are not held yet. They are held for 5 minutes when you confirm on the next step.
        </p>
      </div>
    </aside>
  );
}
