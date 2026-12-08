import { describe, expect, it } from 'vitest';
import { formatCountdown, formatDateTime, formatMoney, formatSeats } from './format.js';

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
