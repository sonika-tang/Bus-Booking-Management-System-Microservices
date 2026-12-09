import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { mockDb } from '../../mocks/db.js';
import { MOCK_BOOKING_IDS, MOCK_TRIP_IDS } from '../../mocks/fixtures.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { parseCheckoutParams } from './checkoutParams.js';
import { paths } from '../../app/paths.js';

const TRIP = MOCK_TRIP_IDS.siemReap;

describe('checkout link', () => {
  it('reads tripId and 1 to 5 unique seats', () => {
    const parse = (query) => parseCheckoutParams(new URLSearchParams(query));
    expect(parse(`tripId=${TRIP}&seats=15,14`)).toEqual({ tripId: TRIP, seatNumbers: [14, 15] });
    expect(parse(`tripId=${TRIP}&seats=1,1`)).toBeNull();
    expect(parse(`tripId=${TRIP}&seats=1,2,3,4,5,6`)).toBeNull();
    expect(parse(`tripId=${TRIP}&seats=0`)).toBeNull();
    expect(parse('seats=1')).toBeNull();
  });

  it('asks a logged-out visitor to log in first and comes back', async () => {
    const { router } = renderApp(paths.checkout(TRIP, [14, 15]));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    await userEvent.type(screen.getByLabelText('Email'), 'dara@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'Review your booking' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?tripId=${TRIP}&seats=14,15`);
  });
});

describe('checkout and KHQR payment', () => {
  it('books, pays with the mock provider and shows CONFIRMED without a refresh', async () => {
    signInAs('passenger');
    const { router } = renderApp(paths.checkout(TRIP, [14, 15]));

    expect(await screen.findByRole('heading', { name: 'Phnom Penh → Siem Reap' })).toBeInTheDocument();
    expect(screen.getByText(/100,000/)).toBeInTheDocument(); // 50,000 × 2, estimated
    await userEvent.click(screen.getByRole('button', { name: 'Confirm and continue to payment' }));

    const qr = await screen.findByRole('img', { name: /KHQR code for payment PAY-/ });
    expect(qr.getAttribute('src')).toMatch(/^data:image\//);
    expect(screen.getByRole('timer')).toHaveTextContent(/[45]:\d\d/);
    expect(screen.getByText('Simulated payment (test mode)')).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/^\/checkout\/[0-9a-f-]+\/pay$/);

    await userEvent.click(screen.getByRole('button', { name: 'Simulate payment' }));
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' })).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/\/confirmed$/);
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    const booking = mockDb().bookings.find((item) => item.tripId === TRIP && item.seatNumbers.join() === '14,15');
    expect(booking.status).toBe('CONFIRMED');
  });

  it('sends the passenger back to seat selection on a seat conflict', async () => {
    signInAs('passenger');
    server.use(
      http.post('*/api/bookings', () =>
        HttpResponse.json(
          {
            error: {
              code: 'SEAT_CONFLICT',
              message: 'The seats could not be reserved.',
              details: { unavailableSeats: [14] },
              requestId: 'r-1',
            },
          },
          { status: 409 },
        ),
      ),
    );
    const { router } = renderApp(paths.checkout(TRIP, [14, 15]));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm and continue to payment' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/trips/${TRIP}`));
    expect(router.state.location.search).toBe('?conflict=14');
    // Wait for the trip to load, otherwise we may find the notice from the loading screen.
    await screen.findByRole('heading', { name: 'Choose your seats' });
    expect(screen.getByText(/seats 14 were just taken/i)).toBeInTheDocument();
  });

  it('does not offer to book seats that availability already shows as taken', async () => {
    signInAs('passenger');
    renderApp(paths.checkout(TRIP, [2, 3])); // held by another passenger in the sample data
    expect(await screen.findByText('Seats 2, 3 are no longer available.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and continue to payment' })).toBeDisabled();
  });

  it('does not offer to book a cancelled trip', async () => {
    signInAs('passenger');
    renderApp(paths.checkout(MOCK_TRIP_IDS.cancelled, [1]));
    expect(await screen.findByText('This trip is not open for booking.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and continue to payment' })).toBeDisabled();
  });

  it('shows an invalid-link message without a trip or seats', async () => {
    signInAs('passenger');
    renderApp('/checkout');
    expect(await screen.findByRole('heading', { name: 'No seats selected' })).toBeInTheDocument();
  });

  it('hides the simulated payment controls for a real provider', async () => {
    signInAs('passenger');
    server.use(
      http.post('*/api/payments', async () => {
        const booking = mockDb().bookings.find((item) => item.status === 'PENDING_PAYMENT');
        return HttpResponse.json(
          {
            data: {
              paymentId: '0f1e2d3c-4b5a-4968-8776-655443322110',
              paymentReference: 'PAY-REAL2345',
              bookingId: booking.bookingId,
              bookingReference: booking.bookingReference,
              amount: booking.totalAmount,
              currency: 'KHR',
              status: 'PENDING',
              provider: 'BAKONG',
              qrString: '000201010212...',
              qrImage: 'data:image/png;base64,AAAA',
              expiresAt: booking.holdExpiresAt,
              paidAt: null,
              createdAt: new Date().toISOString(),
            },
          },
          { status: 201 },
        );
      }),
    );
    renderApp(paths.checkout(TRIP, [30]));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm and continue to payment' }));
    expect(await screen.findByRole('img', { name: 'KHQR code for payment PAY-REAL2345' })).toBeInTheDocument();
    expect(screen.queryByText('Simulated payment (test mode)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simulate payment' })).not.toBeInTheDocument();
  });

  it('stops checking and explains when the payment expires', async () => {
    signInAs('passenger');
    let checks = 0;
    server.use(
      http.post('*/api/payments/:paymentId/check', ({ params }) => {
        checks += 1;
        const payment = mockDb().payments.find((item) => item.paymentId === params.paymentId);
        const { _userId, _mockPaid, ...data } = payment;
        return HttpResponse.json({ data: { ...data, status: 'EXPIRED', bookingStatus: 'EXPIRED' } });
      }),
    );
    renderApp(paths.checkout(TRIP, [31]));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm and continue to payment' }));
    await screen.findByRole('img', { name: /KHQR code/ });

    // The first automatic check happens 5 seconds after the QR appears.
    expect(await screen.findByText('The payment time has run out', {}, { timeout: 7000 })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /KHQR code/ })).not.toBeInTheDocument();
    const after = checks;
    await new Promise((resolve) => setTimeout(resolve, 5500));
    expect(checks).toBe(after);
  }, 20_000);

  it('explains that an expired booking can no longer be paid', async () => {
    signInAs('passenger');
    renderApp(paths.payment(MOCK_BOOKING_IDS.expired));
    expect(await screen.findByText('This booking can no longer be paid')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /KHQR code/ })).not.toBeInTheDocument();
  });

  it('opens the confirmation for a booking that is already confirmed', async () => {
    signInAs('passenger');
    const { router } = renderApp(paths.payment(MOCK_BOOKING_IDS.confirmed));
    await waitFor(() => expect(router.state.location.pathname).toBe(paths.confirmation(MOCK_BOOKING_IDS.confirmed)));
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' })).toBeInTheDocument();
  });

  it('reuses the pending payment when the payment page is opened again', async () => {
    signInAs('passenger');
    const first = renderApp(paths.checkout(TRIP, [32]));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm and continue to payment' }));
    const qr = await screen.findByRole('img', { name: /KHQR code for payment/ });
    const reference = qr.getAttribute('alt');
    const payPath = first.router.state.location.pathname;
    first.unmount();

    renderApp(payPath);
    expect((await screen.findByRole('img', { name: /KHQR code for payment/ })).getAttribute('alt')).toBe(reference);
    expect(mockDb().payments).toHaveLength(1);
  });
});
