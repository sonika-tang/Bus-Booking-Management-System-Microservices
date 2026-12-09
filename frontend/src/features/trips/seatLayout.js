/** Seat capacity allowed for a bus (Schedule: CHECK seat_capacity BETWEEN 10 AND 60). */
export const MIN_SEAT_CAPACITY = 10;
export const MAX_SEAT_CAPACITY = 60;

/** Seats in a row: two either side of the aisle. */
const SEATS_PER_ROW = 4;

function isValidSeatCapacity(seatCapacity) {
  return Number.isInteger(seatCapacity) && seatCapacity >= MIN_SEAT_CAPACITY && seatCapacity <= MAX_SEAT_CAPACITY;
}

/**
 * Rows for a seat map. Each row is { rowNumber, cells }, and cells always has 5 entries:
 * two on the left, the aisle, two on the right. A cell is one of
 *   { type: 'seat', seatNumber }   a seat the passenger can see (its state comes from availability)
 *   { type: 'aisle' }              the gap in the middle of every row
 *   { type: 'empty' }              no seat here (only at the end of a partly filled last row)
 * Returns [] for a capacity outside 10–60 or not a whole number, so the page can show an error
 * instead of drawing a wrong bus.
 */
export function buildSeatLayout(seatCapacity) {
  if (!isValidSeatCapacity(seatCapacity)) return [];

  const rows = [];
  for (let first = 1; first <= seatCapacity; first += SEATS_PER_ROW) {
    const slot = (offset) => {
      const seatNumber = first + offset;
      return seatNumber <= seatCapacity ? { type: 'seat', seatNumber } : { type: 'empty' };
    };
    rows.push({
      rowNumber: rows.length + 1,
      cells: [slot(0), slot(1), { type: 'aisle' }, slot(2), slot(3)],
    });
  }
  return rows;
}
