import { describe, expect, it } from 'vitest';
import { paths } from './paths.js';

const TRIP = '8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20';

describe('admin paths', () => {
  it('builds the bookings link with any of date and tripId, and without a query when neither is given', () => {
    expect(paths.adminBookings()).toBe('/admin/bookings');
    expect(paths.adminBookings({})).toBe('/admin/bookings');
    expect(paths.adminBookings({ date: '', tripId: undefined })).toBe('/admin/bookings');
    expect(paths.adminBookings({ date: '2026-12-10' })).toBe('/admin/bookings?date=2026-12-10');
    expect(paths.adminBookings({ tripId: TRIP })).toBe(`/admin/bookings?tripId=${TRIP}`);
    expect(paths.adminBookings({ date: '2026-12-10', tripId: TRIP })).toBe(
      `/admin/bookings?date=2026-12-10&tripId=${TRIP}`,
    );
  });

  it('does not depend on URLSearchParams.size (missing before Safari 17 and Chrome 113)', () => {
    const descriptor = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size');
    try {
      if (descriptor) delete URLSearchParams.prototype.size;
      expect(paths.adminBookings({ date: '2026-12-10' })).toBe('/admin/bookings?date=2026-12-10');
      expect(paths.adminBookings()).toBe('/admin/bookings');
    } finally {
      if (descriptor) Object.defineProperty(URLSearchParams.prototype, 'size', descriptor);
    }
  });

  it('encodes values', () => {
    expect(paths.adminBookings({ tripId: 'a b&c' })).toBe('/admin/bookings?tripId=a+b%26c');
    expect(paths.adminTripBookings('a/b')).toBe('/admin/trips/a%2Fb');
    expect(paths.adminTrips({ date: '2026-12-10' })).toBe('/admin/trips?date=2026-12-10');
    expect(paths.adminTrips()).toBe('/admin/trips');
  });
});
