import { describe, expect, it } from 'vitest';
import {
  arrivalDayOffset,
  formatCountdown,
  formatDate,
  formatDateTime,
  formatDuration,
  formatMoney,
  formatSeats,
  formatTime,
  isIsoDate,
  phnomPenhDate,
  todayInPhnomPenh,
} from './format.js';

describe('format', () => {
  it('formats whole riel without decimals', () => {
    expect(formatMoney(100000, 'KHR')).toBe('100,000 KHR');
    expect(formatMoney(100000)).toBe('100,000 KHR');
    expect(formatMoney(4000)).toBe('4,000 KHR');
    expect(formatMoney(0)).toBe('0 KHR');
    expect(formatMoney(undefined)).toBe('—');
  });

  it('shows times in Phnom Penh (UTC+7)', () => {
    // 01:00 UTC is 08:00 in Phnom Penh.
    expect(formatDateTime('2026-12-05T01:00:00Z')).toMatch(/8:00\s?AM/);
    expect(formatDateTime(null)).toBe('—');
  });

  it('formats a countdown as m:ss and never goes negative', () => {
    expect(formatCountdown(299_500)).toBe('5:00');
    expect(formatCountdown(61_000)).toBe('1:01');
    expect(formatCountdown(-5)).toBe('0:00');
  });

  it('joins seat numbers', () => {
    expect(formatSeats([14, 15])).toBe('14, 15');
  });
});

describe('trip times (Phnom Penh, UTC+7)', () => {
  it('shows a 24-hour clock time in Phnom Penh', () => {
    expect(formatTime('2026-12-08T23:30:00Z')).toBe('06:30'); // 06:30 the next morning in Phnom Penh
    expect(formatTime('2026-12-09T15:00:00Z')).toBe('22:00');
    expect(formatTime('2026-12-09T17:05:00Z')).toBe('00:05'); // midnight is 00, not 24
    expect(formatTime(null)).toBe('—');
    expect(formatTime('not a date')).toBe('—');
  });

  it('shows the Phnom Penh day, which can differ from the UTC day', () => {
    expect(formatDate('2026-12-08T23:30:00Z')).toBe('Wed, 9 Dec 2026');
    expect(formatDate('2026-12-09T16:59:00Z')).toBe('Wed, 9 Dec 2026');
    expect(formatDate('2026-12-09T17:00:00Z')).toBe('Thu, 10 Dec 2026');
    expect(formatDate(undefined)).toBe('—');
  });

  it('reads a YYYY-MM-DD search date as that day in Phnom Penh', () => {
    expect(formatDate('2026-12-09')).toBe('Wed, 9 Dec 2026');
    expect(phnomPenhDate('2026-12-09')).toBe('2026-12-09');
  });

  it('gives the Phnom Penh calendar day for the search API', () => {
    expect(phnomPenhDate('2026-12-08T16:59:59Z')).toBe('2026-12-08');
    expect(phnomPenhDate('2026-12-08T17:00:00Z')).toBe('2026-12-09');
    expect(phnomPenhDate('')).toBeNull();
  });

  it("knows today's date in Phnom Penh, even when it is still yesterday in UTC", () => {
    expect(todayInPhnomPenh(Date.parse('2026-12-08T18:00:00Z'))).toBe('2026-12-09'); // 01:00 on the 9th
    expect(todayInPhnomPenh(Date.parse('2026-12-09T10:00:00Z'))).toBe('2026-12-09');
    expect(todayInPhnomPenh()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('accepts only real YYYY-MM-DD dates', () => {
    expect(isIsoDate('2026-12-09')).toBe(true);
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('9/12/2026')).toBe(false);
    expect(isIsoDate('2026-12-09T00:00:00Z')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it('formats the journey length', () => {
    expect(formatDuration('2026-12-08T23:30:00Z', '2026-12-09T05:30:00Z')).toBe('6h');
    expect(formatDuration('2026-12-09T01:00:00Z', '2026-12-09T07:30:00Z')).toBe('6h 30m');
    expect(formatDuration('2026-12-09T01:00:00Z', '2026-12-09T01:45:00Z')).toBe('45m');
  });

  it('leaves the duration out when the arrival is missing or not after departure', () => {
    expect(formatDuration('2026-12-09T01:00:00Z', null)).toBeNull();
    expect(formatDuration('2026-12-09T01:00:00Z', '2026-12-09T01:00:00Z')).toBeNull();
    expect(formatDuration('2026-12-09T01:00:00Z', '2026-12-09T00:00:00Z')).toBeNull();
  });

  it('marks next-day arrivals by the Phnom Penh calendar, not UTC', () => {
    // 22:00 → 05:00 in Phnom Penh: both are the same UTC day, but the passenger arrives the next day.
    expect(arrivalDayOffset('2026-12-09T15:00:00Z', '2026-12-09T22:00:00Z')).toBe(1);
    // 06:30 → 12:30 in Phnom Penh: the UTC days differ, but it is a same-day trip.
    expect(arrivalDayOffset('2026-12-08T23:30:00Z', '2026-12-09T05:30:00Z')).toBe(0);
    expect(arrivalDayOffset('2026-12-09T01:00:00Z', null)).toBe(0);
  });
});
