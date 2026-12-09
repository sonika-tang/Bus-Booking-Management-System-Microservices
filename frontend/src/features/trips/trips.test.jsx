import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { mockDb } from '../../mocks/db.js';
import { MOCK_TRIP_IDS } from '../../mocks/fixtures.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { paths } from '../../app/paths.js';
import { formatTime, phnomPenhDate, todayInPhnomPenh } from '../../utils/format.js';

// Seeded mock data: Phnom Penh → Siem Reap leaves tomorrow at 08:00 on a 40-seat bus, fare 50,000 KHR.
// Another passenger has confirmed seats 1, 2 and 3; every other seat is free.
const TRIP = MOCK_TRIP_IDS.siemReap;
const findTrip = (tripId) => mockDb().trips.find((trip) => trip.tripId === tripId);
const tripDate = () => phnomPenhDate(findTrip(TRIP).departureTime);
const searchUrl = (date = tripDate()) => paths.tripSearch({ origin: 'Phnom Penh', destination: 'Siem Reap', date });
/** The result card, once its seat count has loaded (so no request outlives the test that made it). */
async function resultCard() {
  const card = await screen.findByRole('article', { name: /Phnom Penh to Siem Reap, Express 01/ });
  await waitFor(() => expect(card).not.toHaveTextContent('Checking seats…'));
  return card;
}

const error = (status, code) => () =>
  HttpResponse.json({ error: { code, message: 'The service is busy.', requestId: 'req-hidden' } }, { status });

/** Another passenger takes these seats (a confirmed booking in the mock backend). */
function bookSeats(tripId, seatNumbers) {
  mockDb().bookings.push({ bookingId: `other-${seatNumbers.join('-')}`, tripId, seatNumbers, status: 'CONFIRMED' });
}

async function chooseRoute(origin = 'Phnom Penh', destination = 'Siem Reap') {
  const from = await screen.findByRole('combobox', { name: 'Departure' });
  await waitFor(() => expect(from).toBeEnabled());
  await userEvent.selectOptions(from, origin);
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Destination' }), destination);
}

const setDate = (value) => fireEvent.change(screen.getByLabelText('Travel date'), { target: { value } });
const summary = () => within(screen.getByRole('complementary', { name: 'Your seats' }));
const seat = (name) => screen.getByRole('button', { name });

describe('trip search form', () => {
  it('works without an account: loads the cities and starts on today in Phnom Penh', async () => {
    const { router } = renderApp(paths.tripSearch());
    expect(await screen.findByRole('heading', { level: 1, name: 'Find a trip' })).toBeInTheDocument();
    const from = screen.getByRole('combobox', { name: 'Departure' });
    await waitFor(() => expect(from).toBeEnabled());
    const cities = within(from)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(cities).toEqual(['Choose a city', 'Battambang', 'Phnom Penh', 'Siem Reap', 'Sihanoukville']);
    const date = screen.getByLabelText('Travel date');
    expect(date).toHaveValue(todayInPhnomPenh());
    expect(date).toHaveAttribute('min', todayInPhnomPenh());
    expect(screen.getByRole('heading', { name: 'Where are you going?' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/trips'); // no login redirect
  });

  it('asks for the missing fields and does not search', async () => {
    const { router } = renderApp(paths.tripSearch());
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Departure' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    const from = screen.getByRole('combobox', { name: 'Departure' });
    expect(from).toHaveAccessibleDescription('Choose where you are leaving from.');
    expect(from).toHaveFocus();
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveAccessibleDescription(
      'Choose where you are going.',
    );
    expect(router.state.location.search).toBe('');
  });

  it('does not offer the departure city as the destination', async () => {
    renderApp(paths.tripSearch());
    await chooseRoute();
    const to = screen.getByRole('combobox', { name: 'Destination' });
    expect(within(to).getByRole('option', { name: 'Phnom Penh' })).toBeDisabled();
    expect(within(to).getByRole('option', { name: 'Battambang' })).toBeEnabled();
  });

  it('rejects the same city at both ends when it comes from a link', async () => {
    renderApp(`/trips?origin=Phnom+Penh&destination=Phnom+Penh&date=${todayInPhnomPenh()}`);
    expect(await screen.findByRole('combobox', { name: 'Destination' })).toHaveAccessibleDescription(
      'Choose a destination different from the departure.',
    );
    expect(screen.queryByRole('region', { name: /Phnom Penh to/ })).not.toBeInTheDocument();
  });

  it('swaps departure and destination', async () => {
    renderApp(paths.tripSearch());
    await chooseRoute();
    await userEvent.click(screen.getByRole('button', { name: 'Swap departure and destination' }));
    expect(screen.getByRole('combobox', { name: 'Departure' })).toHaveValue('Siem Reap');
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveValue('Phnom Penh');
  });

  it('rejects a date before today in Phnom Penh', async () => {
    const { router } = renderApp(paths.tripSearch());
    await chooseRoute();
    setDate('2020-01-01');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByLabelText('Travel date')).toHaveAccessibleDescription('Choose today or a later date.');
    expect(router.state.location.search).toBe('');
  });

  it('shows a link with a past date as an invalid search, without calling the API', async () => {
    renderApp('/trips?origin=Phnom+Penh&destination=Siem+Reap&date=2020-01-01');
    expect(await screen.findByLabelText('Travel date')).toHaveAccessibleDescription('Choose today or a later date.');
    expect(screen.queryByRole('region', { name: /Phnom Penh to Siem Reap/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('keeps the city list usable after a failed load, with a retry', async () => {
    server.use(http.get('*/api/schedule/locations', error(503, 'DEPENDENCY_UNAVAILABLE'), { once: true }));
    renderApp(paths.tripSearch());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("We couldn't load the list of cities");
    expect(screen.getByRole('combobox', { name: 'Departure' })).toBeDisabled();
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Departure' })).toBeEnabled());
  });
});

describe('trip search results', () => {
  it('searches, puts the search in the URL and shows the trip with seats left from Booking', async () => {
    const { router } = renderApp(paths.tripSearch());
    await chooseRoute();
    setDate(tripDate());
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => expect(router.state.location.search).toBe(searchUrl().replace('/trips', '')));
    const card = await resultCard();
    const trip = findTrip(TRIP);
    expect(card).toHaveTextContent(formatTime(trip.departureTime)); // 08:00, Phnom Penh time
    expect(card).toHaveTextContent(formatTime(trip.arrivalTime)); // 14:00
    expect(card).toHaveTextContent('6h');
    expect(card).toHaveTextContent('Large bus · 40 seats');
    expect(card).toHaveTextContent('50,000 KHR');
    expect(await within(card).findByText('37 seats left')).toBeInTheDocument(); // 40 − seats 1, 2, 3
    expect(within(card).getByRole('link', { name: /Select seats/ })).toHaveAttribute('href', paths.seatSelection(TRIP));
    expect(screen.getByText('1 trip')).toBeInTheDocument();
  });

  it('follows the browser back and forward buttons', async () => {
    const { router } = renderApp(paths.tripSearch());
    await chooseRoute();
    setDate(tripDate());
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await resultCard();

    await act(() => router.navigate(-1));
    expect(await screen.findByRole('heading', { name: 'Where are you going?' })).toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();

    await act(() => router.navigate(1));
    await resultCard();
    expect(screen.getByRole('combobox', { name: 'Departure' })).toHaveValue('Phnom Penh');
    expect(screen.getByLabelText('Travel date')).toHaveValue(tripDate());
  });

  it('says so when no trip runs that day', async () => {
    renderApp(searchUrl('2030-01-01'));
    expect(await screen.findByRole('heading', { name: 'No trips on this date' })).toBeInTheDocument();
    expect(screen.getByText('0 trips')).toBeInTheDocument();
  });

  it('explains a failed search without internal details, and retries', async () => {
    server.use(http.get('*/api/schedule/trips/search', error(500, 'INTERNAL_ERROR'), { once: true }));
    renderApp(searchUrl());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("We couldn't load trips");
    expect(alert).not.toHaveTextContent('req-hidden');
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await resultCard()).toBeInTheDocument();
  });

  it('keeps a trip listed and bookable when its seat count cannot be loaded', async () => {
    server.use(http.get('*/api/bookings/trips/:tripId/availability', error(503, 'DEPENDENCY_UNAVAILABLE')));
    renderApp(searchUrl());
    const card = await resultCard();
    expect(await within(card).findByText('Seats left unavailable')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Select seats/ })).toBeInTheDocument();
  });

  it('marks a full trip as sold out, with no way to pick seats', async () => {
    bookSeats(
      TRIP,
      Array.from({ length: 40 }, (_, index) => index + 1),
    );
    renderApp(searchUrl());
    const card = await resultCard();
    expect(await within(card).findAllByText('Sold out')).toHaveLength(2); // seats left + the action
    expect(within(card).queryByRole('link', { name: /Select seats/ })).not.toBeInTheDocument();
  });

  it('shows a trip without an arrival time', async () => {
    findTrip(TRIP).arrivalTime = null;
    renderApp(searchUrl());
    const card = await resultCard();
    expect(card).toHaveTextContent('Arrival time not listed');
    expect(card).not.toHaveTextContent('6h');
  });

  it('asks for availability once per trip', async () => {
    let calls = 0;
    server.use(
      http.get('*/api/bookings/trips/:tripId/availability', () => {
        calls += 1; // then falls through to the mock backend
      }),
    );
    renderApp(searchUrl());
    await within(await resultCard()).findByText('37 seats left');
    expect(calls).toBe(1);
  });
});

describe('seat selection', () => {
  it('shows the trip and draws booked seats as disabled', async () => {
    renderApp(paths.seatSelection(TRIP));
    expect(await screen.findByRole('heading', { level: 1, name: 'Choose your seats' })).toBeInTheDocument();
    const facts = screen.getByRole('region', { name: 'Trip details' });
    expect(facts).toHaveTextContent('Phnom Penh → Siem Reap');
    expect(facts).toHaveTextContent('Express 01');
    expect(facts).toHaveTextContent('2A-1234 · Large bus · 40 seats');
    expect(summary().getByText('50,000 KHR × 0')).toBeInTheDocument(); // the fare, before any seat
    expect(await screen.findByRole('group', { name: /Seat map/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Seat \d+/ })).toHaveLength(40);
    for (const booked of [1, 2, 3]) expect(seat(`Seat ${booked}, booked`)).toBeDisabled();
    expect(seat('Seat 14')).toBeEnabled();
    expect(seat('Seat 14')).toHaveAttribute('aria-pressed', 'false');
  });

  it('asks Booking for fresh availability every time the page opens', async () => {
    let calls = 0;
    server.use(
      http.get('*/api/bookings/trips/:tripId/availability', () => {
        calls += 1;
      }),
    );
    renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    expect(calls).toBe(1);
  });

  it('selects and removes seats, and totals the fare', async () => {
    renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    expect(summary().getByText('No seats selected yet.')).toBeInTheDocument();

    await userEvent.click(seat('Seat 15'));
    await userEvent.click(seat('Seat 14'));
    expect(seat('Seat 14')).toHaveAttribute('aria-pressed', 'true');
    expect(summary().getByRole('list', { name: 'Selected seats' })).toHaveTextContent('Seat 14×Seat 15×');
    expect(summary().getByText('50,000 KHR × 2')).toBeInTheDocument();
    expect(summary().getAllByText('100,000 KHR')).toHaveLength(2); // the fare line's subtotal and the total

    await userEvent.click(summary().getByRole('button', { name: 'Remove seat 14' }));
    expect(seat('Seat 14')).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(seat('Seat 15')); // tapping a selected seat removes it too
    expect(summary().getByText('No seats selected yet.')).toBeInTheDocument();
    expect(summary().getAllByText('0 KHR')).not.toHaveLength(0);
  });

  it('ignores taps on booked seats', async () => {
    renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    await userEvent.click(seat('Seat 1, booked'));
    expect(summary().getByText('No seats selected yet.')).toBeInTheDocument();
  });

  it('stops at 5 seats and explains why', async () => {
    renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    for (const number of [4, 5, 6, 7, 8]) await userEvent.click(seat(`Seat ${number}`));
    expect(screen.getByText('You can book up to 5 seats at a time. Remove a seat to choose another.')).toBeVisible();

    await userEvent.click(seat('Seat 9'));
    expect(seat('Seat 9')).toHaveAttribute('aria-pressed', 'false');
    expect(seat('Seat 9')).toHaveAttribute('aria-disabled', 'true');
    expect(summary().getByText('50,000 KHR × 5')).toBeInTheDocument();

    await userEvent.click(summary().getByRole('button', { name: 'Remove seat 4' }));
    expect(screen.queryByText(/You can book up to 5 seats/)).not.toBeInTheDocument();
    await userEvent.click(seat('Seat 9'));
    expect(seat('Seat 9')).toHaveAttribute('aria-pressed', 'true');
  });

  it('cannot continue without a seat', async () => {
    renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    expect(summary().getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(summary().getByText('Select at least one seat to continue.')).toBeInTheDocument();
  });

  it('hands the trip and seats to checkout in its link format', async () => {
    renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    await userEvent.click(seat('Seat 15'));
    await userEvent.click(seat('Seat 14'));
    expect(summary().getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      `/checkout?tripId=${TRIP}&seats=14,15`,
    );
  });

  it('asks a logged-out passenger to log in when they continue', async () => {
    const { router } = renderApp(paths.seatSelection(TRIP));
    await screen.findByRole('group', { name: /Seat map/ });
    await userEvent.click(seat('Seat 14'));
    await userEvent.click(summary().getByRole('link', { name: 'Continue' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });

  it('links back to the results for this route and day', async () => {
    const { router } = renderApp(paths.seatSelection(TRIP));
    await userEvent.click(await screen.findByRole('link', { name: /Back to results/ }));
    expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(searchUrl());
    expect(await resultCard()).toBeInTheDocument();
  });

  it('says when every seat is taken', async () => {
    bookSeats(
      TRIP,
      Array.from({ length: 40 }, (_, index) => index + 1),
    );
    renderApp(paths.seatSelection(TRIP));
    expect(await screen.findByText('This trip is sold out')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Seat \d+$/ })).not.toBeInTheDocument();
  });

  it('repeats only seat numbers from a conflict link', async () => {
    renderApp(`${paths.seatSelection(TRIP)}?conflict=FREE%20TICKETS`);
    expect(
      await screen.findByText('Some of your seats were just taken by another passenger. Please choose again.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/FREE TICKETS/)).not.toBeInTheDocument();
  });

  it('shows a not-found message for an unknown trip', async () => {
    renderApp(paths.seatSelection('00000000-0000-4000-8000-000000000000'));
    expect(await screen.findByRole('heading', { name: 'Trip not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find a trip' })).toHaveAttribute('href', '/trips');
  });

  it('does not offer seats on a cancelled trip', async () => {
    renderApp(paths.seatSelection(MOCK_TRIP_IDS.cancelled));
    expect(await screen.findByText('This trip can no longer be booked')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Seat map/ })).not.toBeInTheDocument();
    expect(summary().getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('keeps the trip on screen when the seats fail to load, and retries', async () => {
    server.use(
      http.get('*/api/bookings/trips/:tripId/availability', error(503, 'DEPENDENCY_UNAVAILABLE'), { once: true }),
    );
    renderApp(paths.seatSelection(TRIP));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("We couldn't load the seats");
    expect(screen.getByRole('region', { name: 'Trip details' })).toHaveTextContent('Express 01');
    expect(summary().getByRole('button', { name: 'Continue' })).toBeDisabled();
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('group', { name: /Seat map/ })).toBeInTheDocument();
  });

  it('does not draw a bus whose seat capacity is outside 10–60', async () => {
    server.use(
      http.get('*/api/bookings/trips/:tripId/availability', () =>
        HttpResponse.json({ data: { tripId: TRIP, seatCapacity: 8, availableSeats: [1, 2], unavailableSeats: [] } }),
      ),
    );
    renderApp(paths.seatSelection(TRIP));
    expect(await screen.findByText("We can't show the seat map for this bus")).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Seat map/ })).not.toBeInTheDocument();
  });
});

describe('search to checkout', () => {
  it('goes from search to results to seats to checkout', async () => {
    signInAs('passenger');
    const { router } = renderApp(paths.tripSearch());
    await chooseRoute();
    setDate(tripDate());
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await userEvent.click(within(await resultCard()).getByRole('link', { name: /Select seats/ }));

    await screen.findByRole('group', { name: /Seat map/ });
    await userEvent.click(seat('Seat 14'));
    await userEvent.click(seat('Seat 15'));
    await userEvent.click(summary().getByRole('link', { name: 'Continue' }));

    expect(await screen.findByRole('heading', { name: 'Review your booking' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?tripId=${TRIP}&seats=14,15`);
  });

  it('returns to fresh seats after a 409 SEAT_CONFLICT and lets the passenger choose again', async () => {
    signInAs('passenger');
    // Another passenger takes seat 14 between seat selection and the booking request.
    server.use(
      http.post('*/api/bookings', () => {
        bookSeats(TRIP, [14]);
        return HttpResponse.json(
          {
            error: {
              code: 'SEAT_CONFLICT',
              message: 'The seats could not be reserved.',
              details: { unavailableSeats: [14] },
            },
          },
          { status: 409 },
        );
      }),
    );
    const { router } = renderApp(paths.checkout(TRIP, [14, 15]));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm and continue to payment' }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/trips/${TRIP}`));
    expect(router.state.location.search).toBe('?conflict=14');
    // The notice shows while the trip loads and stays once the seat map is up; check it after the page settles.
    await screen.findByRole('group', { name: /Seat map/ });
    expect(screen.getByText(/Seats 14 were just taken by another passenger/)).toBeInTheDocument();
    expect(seat('Seat 14, booked')).toBeDisabled(); // availability was loaded again
    expect(seat('Seat 15')).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(seat('Seat 15'));
    await userEvent.click(seat('Seat 16'));
    expect(summary().getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      `/checkout?tripId=${TRIP}&seats=15,16`,
    );
  });
});
