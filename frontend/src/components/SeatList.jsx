export function SeatList({ seats, taken = [] }) {
  return (
    <ul className="seat-chips">
      {seats.map((seat) => (
        <li key={seat} className={taken.includes(seat) ? 'seat-chip seat-chip--taken' : 'seat-chip'}>
          {seat}
        </li>
      ))}
    </ul>
  );
}
