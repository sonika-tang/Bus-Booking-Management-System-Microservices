import { afterEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { MOCK_TRIP_IDS } from '../../mocks/fixtures.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { paths } from '../../app/paths.js';
import { dayOf, failWith503, tripById } from './adminTestUtils.js';

// The cancel dialog's booking summary, opened from the trips list. The booking list is replaced per test
// with records shaped like booking-service's GET /api/bookings/trips/:tripId.

afterEach(() => server.events.removeAllListeners());

const TRIP = MOCK_TRIP_IDS.siemReap;
const BOOKINGS_PATH = `*/api/bookings/trips/${TRIP}`;
const inMinutes = (count) => new Date(Date.now() + count * 60_000).toISOString();

let sequence = 0;
function booking(status, seatNumbers, holdExpiresAt) {
  sequence += 1;
  return {
    bookingId: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
    bookingReference: `BK-TEST${String(sequence).padStart(2, '0')}`,
    tripId: TRIP,
    seatNumbers,
    passengerName: 'Test Passenger',
    passengerPhone: '012345678',
    totalAmount: 50000 * seatNumbers.length,
    currency: 'KHR',
    status,
    holdExpiresAt,
    createdAt: inMinutes(-10),
  };
}

const answerBookings = (bookings) => server.use(http.get(BOOKINGS_PATH, () => HttpResponse.json({ data: bookings })));

async function openDialog() {
  signInAs('admin');
  renderApp(paths.adminTrips({ date: dayOf(TRIP) }));
  const row = await screen.findByRole('row', { name: /^Phnom Penh → Siem Reap at 08:00/ });
  await userEvent.click(within(row).getByRole('button', { name: /^Cancel trip/ }));
  const dialog = screen.getByRole('alertdialog', { name: 'Cancel this trip?' });
  await within(dialog).findByText(/active bookings|not changed|could not be checked/);
  return dialog;
}

describe('cancel trip dialog: bookings on the trip', () => {
  it('lists confirmed bookings, which stay confirmed', async () => {
    answerBookings([booking('CONFIRMED', [1, 2], inMinutes(-60)), booking('CONFIRMED', [9], inMinutes(-30))]);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('Bookings on this trip are not changed');
    expect(dialog).toHaveTextContent(
      '2 confirmed bookings (3 seats) will stay confirmed. They are not cancelled or refunded.',
    );
    expect(dialog).not.toHaveTextContent(/unpaid/);
    expect(dialog).toHaveTextContent('These bookings may need to be handled manually.');
  });

  it('warns that an unpaid booking still on hold can be paid after the cancellation', async () => {
    answerBookings([booking('PENDING_PAYMENT', [4, 5], inMinutes(4))]);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('1 unpaid booking (2 seats) can still be paid after the trip is cancelled.');
    expect(dialog).not.toHaveTextContent(/confirmed booking/);
  });

  it('does not count an unpaid booking whose hold is over, nor expired or cancelled ones', async () => {
    answerBookings([
      booking('PENDING_PAYMENT', [4], inMinutes(-1)), // hold over, not yet marked EXPIRED by the backend
      booking('EXPIRED', [6], inMinutes(-20)),
      booking('CANCELLED', [7], inMinutes(5)),
    ]);
    const dialog = await openDialog();
    expect(within(dialog).getByText('There are no active bookings on this trip.')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/unpaid|confirmed booking/);
  });

  it('counts both kinds together, leaving out lapsed holds', async () => {
    answerBookings([
      booking('CONFIRMED', [1], inMinutes(-60)),
      booking('PENDING_PAYMENT', [2, 3], inMinutes(2)),
      booking('PENDING_PAYMENT', [8], inMinutes(-2)),
    ]);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent(
      '1 confirmed booking (1 seat) will stay confirmed. It is not cancelled or refunded.',
    );
    expect(dialog).toHaveTextContent('1 unpaid booking (2 seats) can still be paid after the trip is cancelled.');
  });

  it('says there are none when the trip has no bookings', async () => {
    answerBookings([]);
    const dialog = await openDialog();
    expect(within(dialog).getByText('There are no active bookings on this trip.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('note')).not.toBeInTheDocument();
  });

  it('says the bookings could not be checked, never that there are none, and can check again', async () => {
    failWith503('get', BOOKINGS_PATH);
    const dialog = await openDialog();
    const note = within(dialog).getByRole('note');
    expect(note).toHaveTextContent('Bookings could not be checked');
    expect(note).toHaveTextContent(
      'It is not known whether passengers have confirmed or unpaid bookings on this trip.',
    );
    expect(dialog).not.toHaveTextContent('There are no active bookings on this trip.');
    expect(dialog).not.toHaveTextContent(/\d+ (confirmed|unpaid) booking/);

    // The admin can still decide; nothing was sent yet. Checking again uses the normal answer.
    expect(tripById(TRIP).status).toBe('SCHEDULED');
    answerBookings([booking('CONFIRMED', [1, 2, 3], inMinutes(-60))]);
    await userEvent.click(within(note).getByRole('button', { name: 'Check again' }));
    expect(await within(dialog).findByText(/^1 confirmed booking \(3 seats\) will stay confirmed/)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('Bookings could not be checked');
  });
});
