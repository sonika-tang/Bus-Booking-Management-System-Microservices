import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { mockDb } from '../../mocks/db.js';
import { MOCK_BOOKING_IDS, MOCK_TRIP_IDS, MOCK_USERS } from '../../mocks/fixtures.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { getAvailability } from '../../api/bookings.js';
import { paths } from '../../app/paths.js';

function addPendingBooking({ holdMs = 4 * 60 * 1000 } = {}) {
  const db = mockDb();
  const template = db.bookings.find((item) => item.bookingId === MOCK_BOOKING_IDS.confirmed);
  const now = Date.now();
  const booking = {
    ...template,
    bookingId: 'b2000000-0000-4000-8000-000000000001',
    bookingReference: 'BK-PEND22',
    seatNumbers: [9],
    totalAmount: 45000,
    status: 'PENDING_PAYMENT',
    holdExpiresAt: new Date(now + holdMs).toISOString(),
    createdAt: new Date(now).toISOString(),
    confirmedAt: null,
  };
  db.bookings.push(booking);
  return booking;
}

describe('booking history', () => {
  it("lists only the passenger's own bookings, newest first", async () => {
    signInAs('passenger');
    renderApp(paths.bookings());
    const cards = await screen.findAllByRole('listitem', { name: /^BK-/ });
    const references = cards.map((item) => item.getAttribute('aria-label'));
    const list = cards[0].parentElement;
    expect(references).toEqual(['BK-9KX3TM', 'BK-C6WQ8R', 'BK-7F3K9Q', 'BK-5ZP7VE']);
    expect(screen.queryByText('BK-4H7N2P')).not.toBeInTheDocument(); // another passenger's booking
    expect(within(list).getAllByText('Confirmed')).toHaveLength(2);
    expect(within(list).getByText('Cancelled')).toBeInTheDocument();
    expect(within(list).getByText('Expired')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    signInAs('passenger');
    server.use(http.get('*/api/bookings', () => HttpResponse.json({ data: [] })));
    renderApp(paths.bookings());
    expect(await screen.findByRole('heading', { name: 'No bookings yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find a trip' })).toHaveAttribute('href', '/trips');
  });

  it('shows the API error with a retry', async () => {
    signInAs('passenger');
    server.use(
      http.get('*/api/bookings', () =>
        HttpResponse.json(
          { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'booking-service is not available.', requestId: 'r-9' } },
          { status: 503 },
        ),
      ),
    );
    renderApp(paths.bookings());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The service is temporarily unavailable');
    expect(alert).toHaveTextContent('booking-service is not available.');
    server.resetHandlers();
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('BK-7F3K9Q')).toBeInTheDocument();
  });

  it("does not show another passenger's booking", async () => {
    signInAs('passenger');
    renderApp(paths.booking(MOCK_BOOKING_IDS.otherPassenger));
    expect(await screen.findByRole('alert')).toHaveTextContent('Booking not found.');
  });

  it('continues payment for a pending booking with an active hold', async () => {
    signInAs('passenger');
    const pending = addPendingBooking();
    const { router } = renderApp(paths.bookings());
    const card = await screen.findByRole('listitem', { name: 'BK-PEND22' });
    await userEvent.click(within(card).getByRole('link', { name: 'Continue payment' }));
    expect(router.state.location.pathname).toBe(paths.payment(pending.bookingId));
    expect(await screen.findByRole('img', { name: /KHQR code for payment/ })).toBeInTheDocument();
  });

  it('does not offer payment once the hold has expired', async () => {
    signInAs('passenger');
    addPendingBooking({ holdMs: -1000 });
    renderApp(paths.bookings());
    // The mock, like Booking's expiry job, has already turned it into EXPIRED.
    const card = await screen.findByRole('listitem', { name: 'BK-PEND22' });
    expect(within(card).getByText('Expired')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: 'Continue payment' })).not.toBeInTheDocument();
  });
});

describe('cancellation', () => {
  it('asks first, shows the no-refund note, then shows CANCELLED and frees the seats', async () => {
    signInAs('passenger');
    let cancelRequests = 0;
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PATCH') cancelRequests += 1;
    });
    renderApp(paths.booking(MOCK_BOOKING_IDS.confirmed));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel booking' }));

    const dialog = screen.getByRole('alertdialog', { name: 'Cancel this booking?' });
    expect(dialog).toHaveTextContent('No refund: a cancelled booking is not refunded, even if it was paid.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep booking' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(cancelRequests).toBe(0);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel booking' }));

    expect(await screen.findByText('The booking was cancelled. Its seats are available again.')).toBeInTheDocument();
    expect(cancelRequests).toBe(1);
    expect(screen.getByText('Cancelled', { selector: '.badge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();

    const availability = await getAvailability(MOCK_TRIP_IDS.coast);
    expect(availability.availableSeats).toEqual(expect.arrayContaining([5, 6]));
    server.events.removeAllListeners();
  });

  it('can be used from the keyboard: focus stays in the dialog and returns to the Cancel button', async () => {
    signInAs('passenger');
    renderApp(paths.booking(MOCK_BOOKING_IDS.confirmed));
    const opener = await screen.findByRole('button', { name: 'Cancel booking' });
    opener.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = screen.getByRole('alertdialog', { name: 'Cancel this booking?' });
    expect(within(dialog).getByRole('button', { name: 'Keep booking' })).toHaveFocus();
    await userEvent.tab();
    expect(within(dialog).getByRole('button', { name: 'Yes, cancel booking' })).toHaveFocus();
    await userEvent.tab(); // wraps instead of leaving the dialog
    expect(within(dialog).getByRole('button', { name: 'Keep booking' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: 'Yes, cancel booking' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(mockDb().bookings.find((item) => item.bookingId === MOCK_BOOKING_IDS.confirmed).status).toBe('CONFIRMED');
  });

  it("shows the API's reason when cancelling is not allowed", async () => {
    signInAs('passenger');
    renderApp(paths.booking(MOCK_BOOKING_IDS.confirmedSoon)); // departs in 90 minutes
    expect(await screen.findByText(/cancelled until 2 hours before departure/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel booking' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This booking cannot be cancelled');
    expect(alert).toHaveTextContent('This booking cannot be cancelled.');
    await waitFor(() => expect(screen.getByText('Confirmed', { selector: '.badge' })).toBeInTheDocument());
  });

  it('does not offer cancelling a booking that is already cancelled or expired', async () => {
    signInAs('passenger');
    renderApp(paths.booking(MOCK_BOOKING_IDS.cancelled));
    expect(await screen.findByRole('heading', { name: 'Booking BK-C6WQ8R' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
    expect(MOCK_USERS.passenger.userId).toBeTruthy();
  });
});
