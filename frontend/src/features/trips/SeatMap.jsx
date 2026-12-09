import { Icon } from '../../components/Icon.jsx';

export function SeatMap({ rows, available, selected, atMax, onToggle }) {
  return (
    <div className="bus">
      <div className="bus__front" aria-hidden="true">
        <span className="bus__driver">
          <span className="bus__wheel">
            <Icon name="wheel" size={22} />
          </span>
          Driver
        </span>
        <span>Front</span>
        <span className="bus__door">Door</span>
      </div>
      <div className="seat-grid" role="group" aria-label="Seat map, front of the bus first">
        {rows.map((row) => (
          <div className="seat-row" key={row.rowNumber}>
            {row.cells.map((cell, index) =>
              cell.type === 'seat' ? (
                <Seat
                  key={cell.seatNumber}
                  number={cell.seatNumber}
                  free={available.has(cell.seatNumber)}
                  picked={selected.includes(cell.seatNumber)}
                  atMax={atMax}
                  onToggle={onToggle}
                />
              ) : (
                <span key={`${cell.type}-${index}`} aria-hidden="true" />
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Seat({ number, free, picked, atMax, onToggle }) {
  if (!free && !picked) {
    return (
      <button type="button" className="seat" disabled aria-label={`Seat ${number}, booked`}>
        {number}
      </button>
    );
  }
  const blocked = atMax && !picked;
  return (
    <button
      type="button"
      className="seat"
      aria-label={`Seat ${number}`}
      aria-pressed={picked}
      aria-disabled={blocked || undefined}
      onClick={() => onToggle(number)}
    >
      {number}
    </button>
  );
}

/** The colour key above the map. */
export function SeatLegend() {
  return (
    <ul className="seat-legend" aria-label="Seat colours">
      <li>
        <span className="seat-legend__swatch seat-legend__swatch--available" aria-hidden="true" />
        Available
      </li>
      <li>
        <span className="seat-legend__swatch seat-legend__swatch--selected" aria-hidden="true" />
        Selected
      </li>
      <li>
        <span className="seat-legend__swatch seat-legend__swatch--booked" aria-hidden="true" />
        Booked
      </li>
    </ul>
  );
}
