'use strict';

jest.mock('../src/utils/httpClient');

const { getBooking } = require('../src/clients/booking.client');
const { callService } = require('../src/utils/httpClient');

it('calls the internal endpoint with the request ID and unwraps data', async () => {
  callService.mockResolvedValue({ status: 200, body: { data: { bookingId: 'b1' } } });
  expect(await getBooking('b1', 'request-1')).toEqual({ bookingId: 'b1' });
  expect(callService).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/internal/bookings/b1', requestId: 'request-1' }),
  );
});

it('returns null for 404', async () => {
  callService.mockResolvedValue({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
  expect(await getBooking('b1')).toBeNull();
});

it.each([
  [403, { error: { code: 'FORBIDDEN' } }],
  [200, null],
  [200, { bookingId: 'b1' }],
])('503 for an unexpected answer: %i %j', async (status, body) => {
  callService.mockResolvedValue({ status, body });
  await expect(getBooking('b1')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
});
