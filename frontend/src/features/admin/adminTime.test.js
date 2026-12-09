import { describe, expect, it } from 'vitest';
import { dayAndTime, phnomPenhInputToIso, shiftDay, toPhnomPenhInput } from './adminTime.js';

describe('phnomPenhInputToIso', () => {
  it('adds the Phnom Penh offset (+07:00) to a datetime-local value', () => {
    expect(phnomPenhInputToIso('2026-12-10T07:00')).toBe('2026-12-10T07:00:00+07:00');
    expect(phnomPenhInputToIso('2026-12-10T23:59:30')).toBe('2026-12-10T23:59:30+07:00');
  });

  it('is the same instant as the UTC time 7 hours earlier', () => {
    expect(new Date(phnomPenhInputToIso('2026-12-10T05:30')).toISOString()).toBe('2026-12-09T22:30:00.000Z');
  });

  it('rejects empty, partial and impossible values', () => {
    for (const value of [
      '',
      null,
      undefined,
      '2026-12-10',
      '2026-12-10T7:00',
      '2026-02-30T08:00',
      '2026-12-10T24:00',
    ]) {
      expect(phnomPenhInputToIso(value)).toBeNull();
    }
  });
});

describe('phnomPenhInputToIso: boundaries', () => {
  const utc = (value) => new Date(phnomPenhInputToIso(value)).toISOString();

  it('midnight in Phnom Penh is 17:00 UTC the day before', () => {
    expect(phnomPenhInputToIso('2026-12-10T00:00')).toBe('2026-12-10T00:00:00+07:00');
    expect(utc('2026-12-10T00:00')).toBe('2026-12-09T17:00:00.000Z');
  });

  it('crosses month, year and leap-day boundaries by exactly 7 hours', () => {
    expect(utc('2027-01-01T00:30')).toBe('2026-12-31T17:30:00.000Z');
    expect(utc('2026-03-01T06:59')).toBe('2026-02-28T23:59:00.000Z');
    expect(utc('2028-02-29T03:00')).toBe('2028-02-28T20:00:00.000Z');
    expect(phnomPenhInputToIso('2027-02-29T03:00')).toBeNull(); // not a leap year
  });

  // Cambodia has no daylight saving. These are clock-change moments in the US and Europe: local
  // times that do not exist (or happen twice) there must still convert with a fixed +07:00.
  it.each([
    ['2026-03-08T02:30', '2026-03-07T19:30:00.000Z'], // US spring forward (02:00-03:00 skipped)
    ['2026-11-01T01:30', '2026-10-31T18:30:00.000Z'], // US fall back (01:00-02:00 twice)
    ['2026-03-29T02:30', '2026-03-28T19:30:00.000Z'], // EU spring forward
    ['2026-10-25T02:30', '2026-10-24T19:30:00.000Z'], // EU fall back
  ])('ignores the browser’s daylight saving: %s', (input, expected) => {
    expect(utc(input)).toBe(expected);
  });

  it('gives one fixed offset all year', () => {
    const offsets = ['2026-01-15T12:00', '2026-07-15T12:00'].map(
      (value) => Date.parse(`${value}:00Z`) - Date.parse(phnomPenhInputToIso(value)),
    );
    expect(offsets).toEqual([7 * 3600 * 1000, 7 * 3600 * 1000]);
  });
});

describe('toPhnomPenhInput', () => {
  it('shows a UTC moment as Phnom Penh wall-clock time', () => {
    expect(toPhnomPenhInput('2026-12-09T22:30:00Z')).toBe('2026-12-10T05:30');
    expect(toPhnomPenhInput(Date.parse('2026-12-10T00:00:00Z'))).toBe('2026-12-10T07:00');
  });

  it('round-trips with phnomPenhInputToIso', () => {
    const iso = phnomPenhInputToIso(toPhnomPenhInput('2026-12-31T20:15:00Z'));
    expect(Date.parse(iso)).toBe(Date.parse('2026-12-31T20:15:00Z'));
  });
});

describe('shiftDay', () => {
  it('moves across month and year ends', () => {
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('dayAndTime', () => {
  it('shows a moment as the Phnom Penh day and 24-hour time, across midnight', () => {
    expect(dayAndTime('2026-12-09T16:18:51.689Z')).toBe('Wed, 9 Dec 2026, 23:18');
    expect(dayAndTime('2026-12-09T17:05:00Z')).toBe('Thu, 10 Dec 2026, 00:05'); // already the next day in Phnom Penh
  });
});
