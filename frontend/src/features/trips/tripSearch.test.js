import { describe, expect, it } from 'vitest';
import { busType, hasSearch, isBookable, readSearch, seatsLeftLabel, validateSearch } from './tripSearch.js';
import { paths } from '../../app/paths.js';

const TODAY = '2026-12-09';
const valid = { origin: 'Phnom Penh', destination: 'Siem Reap', date: '2026-12-10' };

describe('readSearch / hasSearch', () => {
  it('reads origin, destination and date from the URL, trimmed, with blanks for missing ones', () => {
    const search = readSearch(new URLSearchParams('origin=%20Phnom%20Penh%20&date=2026-12-10'));
    expect(search).toEqual({ origin: 'Phnom Penh', destination: '', date: '2026-12-10' });
    expect(hasSearch(search)).toBe(true);
    expect(hasSearch(readSearch(new URLSearchParams('')))).toBe(false);
  });
});

describe('validateSearch', () => {
  it('accepts a complete search for today or later', () => {
    expect(validateSearch(valid, TODAY)).toEqual({});
    expect(validateSearch({ ...valid, date: TODAY }, TODAY)).toEqual({});
  });

  it('requires all three fields', () => {
    expect(validateSearch({ origin: '', destination: '', date: '' }, TODAY)).toEqual({
      origin: 'Choose where you are leaving from.',
      destination: 'Choose where you are going.',
      date: 'Choose a travel date.',
    });
  });

  it('rejects the same city at both ends, whatever the case', () => {
    expect(validateSearch({ ...valid, destination: 'phnom penh' }, TODAY)).toEqual({
      destination: 'Choose a destination different from the departure.',
    });
  });

  it('rejects dates before today in Phnom Penh and dates that are not real', () => {
    expect(validateSearch({ ...valid, date: '2026-12-08' }, TODAY)).toEqual({ date: 'Choose today or a later date.' });
    expect(validateSearch({ ...valid, date: '2026-02-30' }, TODAY)).toEqual({ date: 'Enter a valid date.' });
    expect(validateSearch({ ...valid, date: '10/12/2026' }, TODAY)).toEqual({ date: 'Enter a valid date.' });
  });
});

describe('trip display rules', () => {
  it('calls buses of up to 20 seats a minivan', () => {
    expect(busType(15)).toBe('Minivan');
    expect(busType(20)).toBe('Minivan');
    expect(busType(21)).toBe('Large bus');
  });

  it('words the seats left', () => {
    expect(seatsLeftLabel(0)).toBe('Sold out');
    expect(seatsLeftLabel(1)).toBe('1 seat left');
    expect(seatsLeftLabel(37)).toBe('37 seats left');
  });

  it('books only scheduled trips that have not left', () => {
    const now = Date.parse('2026-12-09T00:00:00Z');
    const trip = { status: 'SCHEDULED', departureTime: '2026-12-09T01:00:00Z' };
    expect(isBookable(trip, now)).toBe(true);
    expect(isBookable({ ...trip, status: 'CANCELLED' }, now)).toBe(false);
    expect(isBookable({ ...trip, departureTime: '2026-12-08T23:00:00Z' }, now)).toBe(false);
  });
});

describe('paths.tripSearch', () => {
  it('is /trips without a search, and carries a complete search as query parameters', () => {
    expect(paths.tripSearch()).toBe('/trips');
    expect(paths.tripSearch({ origin: 'Phnom Penh' })).toBe('/trips');
    expect(paths.tripSearch(valid)).toBe('/trips?origin=Phnom+Penh&destination=Siem+Reap&date=2026-12-10');
  });
});
