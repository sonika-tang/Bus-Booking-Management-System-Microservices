import { describe, expect, it } from 'vitest';
import { buildSeatLayout, MAX_SEAT_CAPACITY, MIN_SEAT_CAPACITY } from './seatLayout.js';

const seatNumbers = (rows) =>
  rows.flatMap((row) => row.cells).flatMap((cell) => (cell.type === 'seat' ? [cell.seatNumber] : []));
const range = (count) => Array.from({ length: count }, (_, index) => index + 1);
// A compact picture of a row: seat numbers, "|" for the aisle, "." for empty space.
const picture = (row) =>
  row.cells.map((cell) => (cell.type === 'seat' ? cell.seatNumber : cell.type === 'aisle' ? '|' : '.')).join(' ');

describe('buildSeatLayout', () => {
  it('lays out 44 seats as 11 full rows of 2 + aisle + 2 (the mockup bus)', () => {
    const rows = buildSeatLayout(44);
    expect(rows).toHaveLength(11);
    expect(picture(rows[0])).toBe('1 2 | 3 4');
    expect(picture(rows[1])).toBe('5 6 | 7 8');
    expect(picture(rows[10])).toBe('41 42 | 43 44');
    expect(rows.map((row) => row.rowNumber)).toEqual(range(11));
  });

  it('lays out the smallest bus (10 seats) with a half-filled last row', () => {
    const rows = buildSeatLayout(10);
    expect(rows.map(picture)).toEqual(['1 2 | 3 4', '5 6 | 7 8', '9 10 | . .']);
  });

  it('lays out 30 seats with two seats in the last row', () => {
    const rows = buildSeatLayout(30);
    expect(rows).toHaveLength(8);
    expect(picture(rows[6])).toBe('25 26 | 27 28');
    expect(picture(rows[7])).toBe('29 30 | . .');
  });

  it('lays out the largest bus (60 seats) as 15 full rows', () => {
    const rows = buildSeatLayout(60);
    expect(rows).toHaveLength(15);
    expect(picture(rows[14])).toBe('57 58 | 59 60');
  });

  it('fills a partial last row from the left, for every remainder', () => {
    expect(picture(buildSeatLayout(13).at(-1))).toBe('13 . | . .');
    expect(picture(buildSeatLayout(15).at(-1))).toBe('13 14 | 15 .'); // the seeded minivan
    expect(picture(buildSeatLayout(42).at(-1))).toBe('41 42 | . .');
  });

  it('numbers every seat once, in order, from 1 to the capacity and never beyond', () => {
    for (let capacity = MIN_SEAT_CAPACITY; capacity <= MAX_SEAT_CAPACITY; capacity += 1) {
      const rows = buildSeatLayout(capacity);
      expect(seatNumbers(rows)).toEqual(range(capacity));
      expect(rows).toHaveLength(Math.ceil(capacity / 4));
      for (const row of rows) {
        expect(row.cells).toHaveLength(5);
        expect(row.cells[2]).toEqual({ type: 'aisle' });
      }
      // Empty space only ever appears in the last row.
      const empties = rows.slice(0, -1).flatMap((row) => row.cells.filter((cell) => cell.type === 'empty'));
      expect(empties).toEqual([]);
    }
  });

  it('returns no rows for a capacity the API does not allow', () => {
    for (const capacity of [0, 9, 61, -4, 40.5, NaN, Infinity, '40', null, undefined]) {
      expect(buildSeatLayout(capacity)).toEqual([]);
    }
  });
});
