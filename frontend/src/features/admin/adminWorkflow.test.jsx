import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server } from '../../mocks/node.js';
import { mockDb } from '../../mocks/db.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { createBooking } from '../../api/bookings.js';
import { listBuses } from '../../api/schedule.js';
import { todayInPhnomPenh } from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { shiftDay } from './adminTime.js';
import { recordAdminRequests } from './adminTestUtils.js';

afterEach(() => server.events.removeAllListeners());

// Issue #21 acceptance criteria, end to end through the real pages and the mock backend:
//  1. a trip the admin creates appears in passenger search at the same Phnom Penh time;
//  2. once the admin cancels it, the booking backend refuses it (not only hidden on screen);
//  3. a passenger cannot open admin pages, and the admin API refuses passenger tokens.
describe('admin workflow: bus → route → trip → passenger search → cancel', () => {
  it('runs end to end', async () => {
    const day = shiftDay(todayInPhnomPenh(), 4);

    // 1. Admin adds a bus.
    signInAs('admin');
    let view = renderApp(paths.adminBuses());
    const busForm = await screen.findByRole('form', { name: 'Add a bus' });
    await userEvent.type(within(busForm).getByLabelText('Name'), 'Mekong Star');
    await userEvent.type(within(busForm).getByLabelText('Plate number'), '3K-2468');
    await userEvent.type(within(busForm).getByLabelText('Seat capacity'), '35');
    await userEvent.click(within(busForm).getByRole('button', { name: 'Add bus' }));
    expect(await within(busForm).findByText('Bus Mekong Star (3K-2468) added.')).toBeInTheDocument();
    view.unmount();

    // 2. Admin adds a route between two cities passengers could not choose before.
    view = renderApp(paths.adminRoutes());
    const routeForm = await screen.findByRole('form', { name: 'Add a route' });
    await userEvent.type(within(routeForm).getByLabelText('From'), 'Kampot');
    await userEvent.type(within(routeForm).getByLabelText('To'), 'Kep');
    await userEvent.click(within(routeForm).getByRole('button', { name: 'Add route' }));
    expect(await within(routeForm).findByText('Route Kampot → Kep added.')).toBeInTheDocument();
    view.unmount();

    // 3. Admin schedules a trip on them, 07:45 Phnom Penh time.
    view = renderApp(paths.adminNewTrip());
    const tripForm = await screen.findByRole('form', { name: 'New trip' });
    await userEvent.selectOptions(within(tripForm).getByLabelText('Route'), 'Kampot → Kep');
    await userEvent.selectOptions(within(tripForm).getByLabelText('Bus'), 'Mekong Star · 3K-2468 · 35 seats');
    fireEvent.change(within(tripForm).getByLabelText('Departure'), { target: { value: `${day}T07:45` } });
    fireEvent.change(within(tripForm).getByLabelText('Arrival (optional)'), { target: { value: `${day}T08:30` } });
    await userEvent.type(within(tripForm).getByLabelText('Fare per seat (KHR)'), '15000');
    await userEvent.click(within(tripForm).getByRole('button', { name: 'Create trip' }));

    // 4. It is listed for that Phnom Penh day in the admin trip list.
    await waitFor(() => expect(view.router.state.location.search).toBe(`?date=${day}`));
    const adminRow = await screen.findByRole('row', { name: /^Kampot → Kep at 07:45/ });
    expect(within(adminRow).getByText('Scheduled')).toBeInTheDocument();
    expect(within(adminRow).getByText('15,000 KHR')).toBeInTheDocument();
    const trip = mockDb().trips.find((item) => item.route.origin === 'Kampot');
    expect(trip.departureTime).toBe(`${day}T00:45:00Z`); // stored as UTC: 07:45 - 7 h
    view.unmount();

    // 5-6. A passenger finds it through the search page, at the same Phnom Penh time.
    signInAs('passenger');
    view = renderApp(paths.tripSearch());
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Departure' })).toBeEnabled());
    // The new route's cities are offered in the search dropdowns.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Departure' }), 'Kampot');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Destination' }), 'Kep');
    fireEvent.change(screen.getByLabelText('Travel date'), { target: { value: day } });
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    const card = await screen.findByRole('article', { name: /Kampot to Kep, Mekong Star/ });
    expect(within(card).getByText('07:45')).toBeInTheDocument();
    expect(within(card).getByText('08:30')).toBeInTheDocument();
    expect(within(card).getByText('15,000 KHR')).toBeInTheDocument();
    view.unmount();

    // 7. The passenger cannot open the admin pages, and the admin API refuses their token.
    const adminRequests = recordAdminRequests();
    view = renderApp(paths.adminTrips({ date: day }));
    expect(
      await screen.findByRole('heading', { level: 1, name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(adminRequests).toEqual([]);
    await expect(listBuses()).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    view.unmount();

    // 8. Admin cancels the trip after confirming.
    signInAs('admin');
    view = renderApp(paths.adminTrips({ date: day }));
    const row = await screen.findByRole('row', { name: /^Kampot → Kep at 07:45/ });
    await userEvent.click(within(row).getByRole('button', { name: /^Cancel trip/ }));
    const dialog = screen.getByRole('alertdialog', { name: 'Cancel this trip?' });
    expect(await within(dialog).findByText('There are no active bookings on this trip.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel trip' }));
    await waitFor(() => expect(within(row).getByText('Cancelled')).toBeInTheDocument());
    view.unmount();

    // 9. The booking backend refuses the cancelled trip, and search no longer shows it.
    signInAs('passenger');
    await expect(createBooking({ tripId: trip.tripId, seatNumbers: [1] })).rejects.toMatchObject({
      status: 409,
      code: 'TRIP_NOT_BOOKABLE',
    });
    expect(mockDb().bookings.some((booking) => booking.tripId === trip.tripId)).toBe(false);
    renderApp(paths.tripSearch({ origin: 'Kampot', destination: 'Kep', date: day }));
    await waitFor(() => expect(screen.queryByRole('article', { name: /Kampot to Kep/ })).not.toBeInTheDocument());
    expect(await screen.findByText(/no trips/i)).toBeInTheDocument();
  });
});
