import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { mockDb } from '../../mocks/db.js';
import { MOCK_BUS_IDS, MOCK_ROUTE_IDS, MOCK_TRIP_IDS } from '../../mocks/fixtures.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { createBooking } from '../../api/bookings.js';
import { searchTrips } from '../../api/schedule.js';
import { todayInPhnomPenh } from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { shiftDay } from './adminTime.js';
import { dayOf, failWith503, holdRequests, recordAdminRequests, recordBodies, tripById } from './adminTestUtils.js';

afterEach(() => server.events.removeAllListeners());

const ADMIN_PAGES = [
  paths.admin(),
  paths.adminBuses(),
  paths.adminRoutes(),
  paths.adminTrips(),
  paths.adminNewTrip(),
  paths.adminBookings(),
  paths.adminTripBookings(MOCK_TRIP_IDS.siemReap),
];

describe('admin access', () => {
  it.each(ADMIN_PAGES)('a passenger opening %s directly gets the forbidden page and no admin data', async (path) => {
    signInAs('passenger');
    const requests = recordAdminRequests();
    renderApp(path);
    expect(
      await screen.findByRole('heading', { level: 1, name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Admin' })).not.toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it.each(ADMIN_PAGES)('a guest opening %s is sent to log in', async (path) => {
    const { router } = renderApp(path);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});

describe('admin layout', () => {
  it('has the admin sidebar with the current section marked', async () => {
    signInAs('admin');
    renderApp(paths.adminRoutes());
    const nav = await screen.findByRole('navigation', { name: 'Admin' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Dashboard', '/admin'],
      ['Buses', '/admin/buses'],
      ['Routes', '/admin/routes'],
      ['Trips & schedules', '/admin/trips'],
      ['Bookings', '/admin/bookings'],
      ['Passenger site', '/'],
    ]);
    expect(within(nav).getByRole('link', { name: 'Routes' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    // The account stays in the header (no menu toggle: the sidebar is the navigation).
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it('navigates between sections from the sidebar', async () => {
    signInAs('admin');
    const { router } = renderApp(paths.admin());
    const nav = await screen.findByRole('navigation', { name: 'Admin' });
    await userEvent.click(within(nav).getByRole('link', { name: 'Buses' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Buses' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/buses');
  });

  it('shows Not found for an unknown admin page', async () => {
    signInAs('admin');
    renderApp('/admin/nothing-here');
    expect(await screen.findByRole('heading', { level: 1, name: /not found/i })).toBeInTheDocument();
  });
});

describe('admin dashboard', () => {
  it('welcomes the admin, keeps its heading and links to each section', async () => {
    signInAs('admin');
    renderApp(paths.admin());
    expect(await screen.findByRole('heading', { level: 1, name: 'Admin dashboard' })).toBeInTheDocument();
    expect(screen.getByText(/^Welcome, System Administrator\./)).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Admin sections' });
    for (const [name, href] of [
      ['Buses', '/admin/buses'],
      ['Routes', '/admin/routes'],
      ['Trips & schedules', '/admin/trips'],
      ['Bookings', '/admin/bookings'],
    ]) {
      expect(within(sections).getByRole('link', { name: new RegExp(`^${name}`) })).toHaveAttribute('href', href);
    }
  });

  it("lists today's scheduled trips only (Phnom Penh day), each linking to its bookings", async () => {
    signInAs('admin');
    const today = todayInPhnomPenh();
    const template = tripById(MOCK_TRIP_IDS.siemReap);
    mockDb().trips.push(
      { ...template, tripId: 'd0000000-0000-4000-8000-000000000001', departureTime: `${today}T05:00:00Z` },
      {
        ...template,
        tripId: 'd0000000-0000-4000-8000-000000000002',
        departureTime: `${today}T06:00:00Z`,
        status: 'CANCELLED',
      },
    );
    renderApp(paths.admin());
    const list = await screen.findByRole('list', { name: 'Today’s scheduled trips' });
    const link = within(list).getByRole('link', { name: '12:00 Phnom Penh → Siem Reap' }); // 05:00Z = 12:00 PP
    expect(link).toHaveAttribute('href', paths.adminTripBookings('d0000000-0000-4000-8000-000000000001'));
    expect(within(list).queryByRole('link', { name: /^13:00/ })).not.toBeInTheDocument(); // the cancelled one
  });

  it('shows an empty state and an error with retry', async () => {
    signInAs('admin');
    server.use(http.get('*/api/schedule/trips', () => HttpResponse.json({ data: [] })));
    const { unmount } = renderApp(paths.admin());
    expect(await screen.findByRole('heading', { name: 'No scheduled trips today' })).toBeInTheDocument();
    unmount();

    failWith503('get', '*/api/schedule/trips');
    renderApp(paths.admin());
    expect(screen.getByText(/Loading today/)).toBeInTheDocument();
    expect(await screen.findByText('schedule-service is not available.')).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('schedule-service is not available.')).not.toBeInTheDocument());
  });
});

describe('buses page', () => {
  const form = () => screen.getByRole('form', { name: 'Add a bus' });
  const fill = async ({ name = '', plate = '', seats = '' }) => {
    if (name) await userEvent.type(within(form()).getByLabelText('Name'), name);
    if (plate) await userEvent.type(within(form()).getByLabelText('Plate number'), plate);
    if (seats) await userEvent.type(within(form()).getByLabelText('Seat capacity'), seats);
  };
  const submit = () => userEvent.click(within(form()).getByRole('button', { name: /Add bus|Adding/ }));

  it('lists the buses with plate and capacity, sorted by name', async () => {
    signInAs('admin');
    renderApp(paths.adminBuses());
    expect(screen.getByText('Loading buses…')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Buses' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'Coastal 02',
      'Express 01',
      'Night Liner',
    ]);
    expect(within(rows[1]).getByText('2A-1234')).toBeInTheDocument();
    expect(within(rows[1]).getByText('40')).toBeInTheDocument();
  });

  it('adds a bus: success message, updated list, cleared form', async () => {
    signInAs('admin');
    renderApp(paths.adminBuses());
    await screen.findByRole('table', { name: 'Buses' });
    await fill({ name: 'Sky Liner', plate: '3A-7777', seats: '45' });
    await submit();

    expect(await within(form()).findByText('Bus Sky Liner (3A-7777) added.')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Buses' });
    expect(within(table).getByRole('rowheader', { name: 'Sky Liner' })).toBeInTheDocument();
    expect(within(form()).getByLabelText('Name')).toHaveValue('');
    expect(mockDb().buses).toContainEqual(expect.objectContaining({ plateNumber: '3A-7777', seatCapacity: 45 }));
  });

  it('sends one request however often the button is pressed, and shows that it is saving', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/buses');
    const release = holdRequests('post', '*/api/schedule/buses');
    renderApp(paths.adminBuses());
    await screen.findByRole('table', { name: 'Buses' });
    await fill({ name: 'Once Only', plate: '3B-0001', seats: '30' });
    await submit();
    const button = within(form()).getByRole('button', { name: 'Adding…' });
    expect(button).toBeDisabled();
    expect(within(form()).getByLabelText('Name')).toBeDisabled();
    await userEvent.click(button);
    fireEvent.submit(form()); // even a forced second submit is ignored while the first is in flight
    release();
    expect(await within(form()).findByText('Bus Once Only (3B-0001) added.')).toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    expect(mockDb().buses.filter((bus) => bus.plateNumber === '3B-0001')).toHaveLength(1);
  });

  it('removes the previous success message when the next attempt fails the local checks', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/buses');
    renderApp(paths.adminBuses());
    await screen.findByRole('table', { name: 'Buses' });
    await fill({ name: 'Sky Liner', plate: '3A-7777', seats: '45' });
    await submit();
    expect(await within(form()).findByText('Bus Sky Liner (3A-7777) added.')).toBeInTheDocument();

    await fill({ name: 'Too Small', plate: '3A-8888', seats: '5' }); // fails before any request
    await submit();
    expect(within(form()).getByLabelText('Seat capacity')).toHaveAccessibleDescription(
      'Enter a whole number from 10 to 60.',
    );
    expect(within(form()).queryByText(/added\./)).not.toBeInTheDocument();
    expect(bodies).toHaveLength(1);
  });

  it('checks the fields before sending anything', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/buses');
    renderApp(paths.adminBuses());
    await screen.findByRole('form', { name: 'Add a bus' });
    await fill({ seats: '61' });
    await submit();
    expect(within(form()).getByLabelText('Name')).toHaveAccessibleDescription('Enter the bus name.');
    expect(within(form()).getByLabelText('Plate number')).toHaveAccessibleDescription('Enter the plate number.');
    expect(within(form()).getByLabelText('Seat capacity')).toHaveAccessibleDescription(
      'Enter a whole number from 10 to 60.',
    );
    expect(bodies).toEqual([]);
  });

  it('shows the server error for a plate number already in use and keeps the input', async () => {
    signInAs('admin');
    renderApp(paths.adminBuses());
    await screen.findByRole('form', { name: 'Add a bus' });
    await fill({ name: 'Copy', plate: '2a-1234', seats: '40' });
    await submit();
    await waitFor(() =>
      expect(within(form()).getByLabelText('Plate number')).toHaveAccessibleDescription('Already in use.'),
    );
    expect(within(form()).getByLabelText('Name')).toHaveValue('Copy');
  });

  it('shows an empty state, and a load error with retry', async () => {
    signInAs('admin');
    server.use(http.get('*/api/schedule/buses', () => HttpResponse.json({ data: [] })));
    const { unmount } = renderApp(paths.adminBuses());
    expect(await screen.findByRole('heading', { name: 'No buses yet' })).toBeInTheDocument();
    unmount();

    failWith503('get', '*/api/schedule/buses');
    renderApp(paths.adminBuses());
    expect(await screen.findByText('schedule-service is not available.')).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Buses' })).toBeInTheDocument();
  });
});

describe('routes page', () => {
  const form = () => screen.getByRole('form', { name: 'Add a route' });
  const fill = async (origin, destination) => {
    await userEvent.type(within(form()).getByLabelText('From'), origin);
    await userEvent.type(within(form()).getByLabelText('To'), destination);
    await userEvent.click(within(form()).getByRole('button', { name: 'Add route' }));
  };

  it('lists routes and adds one', async () => {
    signInAs('admin');
    renderApp(paths.adminRoutes());
    const table = await screen.findByRole('table', { name: 'Routes' });
    expect(within(table).getAllByRole('row')).toHaveLength(5); // header + 4 routes
    await fill('Phnom Penh', 'Kep');
    expect(await within(form()).findByText('Route Phnom Penh → Kep added.')).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: 'Kep' })).toBeInTheDocument();
    expect(within(form()).getByLabelText('From')).toHaveValue('');
  });

  it('removes the previous success message when the next attempt fails the local checks', async () => {
    signInAs('admin');
    renderApp(paths.adminRoutes());
    await screen.findByRole('table', { name: 'Routes' });
    await fill('Phnom Penh', 'Kep');
    expect(await within(form()).findByText('Route Phnom Penh → Kep added.')).toBeInTheDocument();
    await fill('Kep', 'KEP');
    expect(within(form()).getByLabelText('To')).toHaveAccessibleDescription(
      'Must be different from the departure city.',
    );
    expect(within(form()).queryByText(/added\./)).not.toBeInTheDocument();
  });

  it('refuses the same city twice without a request', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/routes');
    renderApp(paths.adminRoutes());
    await screen.findByRole('form', { name: 'Add a route' });
    await fill('Kampot', 'kampot');
    expect(within(form()).getByLabelText('To')).toHaveAccessibleDescription(
      'Must be different from the departure city.',
    );
    expect(bodies).toEqual([]);
  });

  it('shows a duplicate route (an error for no field) above the form', async () => {
    signInAs('admin');
    renderApp(paths.adminRoutes());
    await screen.findByRole('form', { name: 'Add a route' });
    await fill('phnom penh', 'siem reap');
    const alert = await within(form()).findByRole('alert');
    expect(alert).toHaveTextContent('Could not save');
    expect(alert).toHaveTextContent('This route already exists.');
  });

  it('shows backend field errors under their fields', async () => {
    signInAs('admin');
    server.use(
      http.post('*/api/schedule/routes', () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid input.',
              details: { destination: 'Origin and destination must be different.' },
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp(paths.adminRoutes());
    await screen.findByRole('form', { name: 'Add a route' });
    await fill('Kampot', 'Kampöt');
    await waitFor(() =>
      expect(within(form()).getByLabelText('To')).toHaveAccessibleDescription(
        'Origin and destination must be different.',
      ),
    );
  });
});

describe('trips page', () => {
  const rowFor = (name) => screen.findByRole('row', { name });

  it('lists every trip of the chosen day, with times, route, bus, fare and status', async () => {
    signInAs('admin');
    renderApp(paths.adminTrips({ date: dayOf(MOCK_TRIP_IDS.siemReap) }));
    expect(screen.getByRole('heading', { level: 1, name: 'Trips & schedules' })).toBeInTheDocument();
    const siemReap = await rowFor(/^Phnom Penh → Siem Reap at 08:00/);
    expect(within(siemReap).getByText('14:00')).toBeInTheDocument(); // arrival (6 hours)
    expect(within(siemReap).getByText('Express 01')).toBeInTheDocument();
    expect(within(siemReap).getByText('50,000 KHR')).toBeInTheDocument();
    expect(within(siemReap).getByText('Scheduled')).toBeInTheDocument();
    expect(within(siemReap).getByRole('link', { name: 'Bookings' })).toHaveAttribute(
      'href',
      paths.adminTripBookings(MOCK_TRIP_IDS.siemReap),
    );
    // A cancelled trip is listed but offers no cancel action.
    const battambang = screen.getByRole('row', { name: /^Phnom Penh → Battambang at 09:00/ });
    expect(within(battambang).getByText('Cancelled')).toBeInTheDocument();
    expect(within(battambang).queryByRole('button', { name: /Cancel/ })).not.toBeInTheDocument();
  });

  it('reloads when the day changes (date picker and day buttons)', async () => {
    signInAs('admin');
    const siemReapDay = dayOf(MOCK_TRIP_IDS.siemReap);
    const coastDay = dayOf(MOCK_TRIP_IDS.coast);
    const { router } = renderApp(paths.adminTrips({ date: siemReapDay }));
    await rowFor(/^Phnom Penh → Siem Reap/);

    fireEvent.change(screen.getByLabelText('Departure day (Phnom Penh)'), { target: { value: coastDay } });
    expect(await rowFor(/^Phnom Penh → Sihanoukville/)).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /^Phnom Penh → Siem Reap/ })).not.toBeInTheDocument();
    expect(router.state.location.search).toBe(`?date=${coastDay}`);

    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(router.state.location.search).toBe(`?date=${shiftDay(coastDay, -1)}`));
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(router.state.location.search).toBe(`?date=${todayInPhnomPenh()}`));
  });

  it('shows the newest day only, even when an older day answers last', async () => {
    signInAs('admin');
    const siemReapDay = dayOf(MOCK_TRIP_IDS.siemReap);
    const coastDay = dayOf(MOCK_TRIP_IDS.coast);
    // The first day's answer is held back, so it arrives after the second day's.
    const release = holdRequests('get', '*/api/schedule/trips', {
      only: (request) => new URL(request.url).searchParams.get('date') === siemReapDay,
    });
    const answered = [];
    server.events.on('response:mocked', ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === '/api/schedule/trips') answered.push(url.searchParams.get('date'));
    });
    renderApp(paths.adminTrips({ date: siemReapDay }));
    fireEvent.change(await screen.findByLabelText('Departure day (Phnom Penh)'), { target: { value: coastDay } });
    expect(await rowFor(/^Phnom Penh → Sihanoukville/)).toBeInTheDocument();
    release();
    await waitFor(() => expect(answered).toEqual([coastDay, siemReapDay]));
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the late answer reach React
    expect(screen.getByRole('row', { name: /^Phnom Penh → Sihanoukville/ })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /^Phnom Penh → Siem Reap/ })).not.toBeInTheDocument();
  });

  it('shows an empty day with a way to create a trip, and a load error', async () => {
    signInAs('admin');
    const { unmount } = renderApp(paths.adminTrips({ date: '2031-05-10' }));
    expect(await screen.findByRole('heading', { name: 'No trips on this day' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a trip' })).toHaveAttribute('href', '/admin/trips/new');
    unmount();

    failWith503('get', '*/api/schedule/trips');
    renderApp(paths.adminTrips());
    expect(await screen.findByText('schedule-service is not available.')).toBeInTheDocument();
  });

  it('falls back to today for a bad date in the URL', async () => {
    signInAs('admin');
    renderApp('/admin/trips?date=2026-02-30');
    expect(await screen.findByLabelText('Departure day (Phnom Penh)')).toHaveValue(todayInPhnomPenh());
  });

  it('cancels only after confirming; the backend then refuses search and booking', async () => {
    signInAs('admin');
    const date = dayOf(MOCK_TRIP_IDS.siemReap);
    const patches = recordBodies('PATCH', `/api/schedule/trips/${MOCK_TRIP_IDS.siemReap}/status`);
    renderApp(paths.adminTrips({ date }));
    const row = await rowFor(/^Phnom Penh → Siem Reap at 08:00/);
    await userEvent.click(within(row).getByRole('button', { name: /^Cancel trip/ }));

    const dialog = screen.getByRole('alertdialog', { name: 'Cancel this trip?' });
    expect(dialog).toHaveTextContent(/Phnom Penh → Siem Reap, .* at 08:00, will be cancelled/);
    expect(dialog).toHaveTextContent('Passengers can no longer find or book it.');
    expect(
      await within(dialog).findByText(
        '1 confirmed booking (3 seats) will stay confirmed. It is not cancelled or refunded.',
      ),
    ).toBeInTheDocument();
    // The seeded EXPIRED and CANCELLED bookings on this trip hold no seats and are not mentioned.
    expect(dialog).not.toHaveTextContent(/unpaid/);
    expect(dialog).toHaveTextContent('These bookings may need to be handled manually.');
    expect(within(dialog).getByRole('button', { name: 'Keep trip' })).toHaveFocus(); // safe choice first
    expect(patches).toEqual([]); // nothing sent yet

    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel trip' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(patches).toEqual([{ status: 'CANCELLED' }]);
    expect(within(row).getByText('Cancelled')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Cancel trip/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Trip cancelled: Phnom Penh → Siem Reap at 08:00/)).toBeInTheDocument();

    expect(await searchTrips({ origin: 'Phnom Penh', destination: 'Siem Reap', date })).toEqual([]);
    signInAs('passenger');
    await expect(createBooking({ tripId: MOCK_TRIP_IDS.siemReap, seatNumbers: [30] })).rejects.toMatchObject({
      status: 409,
      code: 'TRIP_NOT_BOOKABLE',
    });
  });

  it('keeps the trip when the admin backs out (button or Escape)', async () => {
    signInAs('admin');
    renderApp(paths.adminTrips({ date: dayOf(MOCK_TRIP_IDS.coast) }));
    const row = await rowFor(/^Phnom Penh → Sihanoukville/);
    await userEvent.click(within(row).getByRole('button', { name: /^Cancel trip/ }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep trip' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: /^Cancel trip/ }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(tripById(MOCK_TRIP_IDS.coast).status).toBe('SCHEDULED');
  });

  it('works from the keyboard alone: focus stays in the dialog and comes back to the row', async () => {
    signInAs('admin');
    renderApp(paths.adminTrips({ date: dayOf(MOCK_TRIP_IDS.coast) }));
    const row = await rowFor(/^Phnom Penh → Sihanoukville/);
    const opener = within(row).getByRole('button', { name: /^Cancel trip/ });
    opener.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = screen.getByRole('alertdialog', { name: 'Cancel this trip?' });
    await within(dialog).findByText(/confirmed booking/);
    expect(within(dialog).getByRole('button', { name: 'Keep trip' })).toHaveFocus();
    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement);
    }
    await userEvent.keyboard('{Escape}');
    expect(opener).toHaveFocus(); // back where the admin was

    // Confirming removes the row's Cancel button, so focus goes to the main content.
    await userEvent.keyboard('{Enter}');
    await within(screen.getByRole('alertdialog')).findByText(/confirmed booking/);
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Yes, cancel trip' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(within(row).getByText('Cancelled')).toBeInTheDocument());
    expect(within(row).queryByRole('button', { name: /^Cancel trip/ })).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('shows a refused cancellation (409 INVALID_STATUS_CHANGE) in the dialog', async () => {
    signInAs('admin');
    // Another admin cancelled it a moment ago: the list still says Scheduled, the backend refuses.
    const date = dayOf(MOCK_TRIP_IDS.coast);
    renderApp(paths.adminTrips({ date }));
    const row = await rowFor(/^Phnom Penh → Sihanoukville/);
    tripById(MOCK_TRIP_IDS.coast).status = 'CANCELLED';
    await userEvent.click(within(row).getByRole('button', { name: /^Cancel trip/ }));
    const dialog = screen.getByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel trip' }));
    expect(await within(dialog).findByText('This change is not allowed')).toBeInTheDocument();
    expect(within(dialog).getByText('A CANCELLED trip cannot be changed to CANCELLED.')).toBeInTheDocument();
  });
});

describe('new trip page', () => {
  const form = () => screen.getByRole('form', { name: 'New trip' });
  const fillTrip = async ({ route, bus, departure, arrival, fare }) => {
    await screen.findByRole('form', { name: 'New trip' });
    if (route) await userEvent.selectOptions(within(form()).getByLabelText('Route'), route);
    if (bus) await userEvent.selectOptions(within(form()).getByLabelText('Bus'), bus);
    if (departure) fireEvent.change(within(form()).getByLabelText('Departure'), { target: { value: departure } });
    if (arrival) {
      fireEvent.change(within(form()).getByLabelText('Arrival (optional)'), { target: { value: arrival } });
    }
    if (fare) await userEvent.type(within(form()).getByLabelText('Fare per seat (KHR)'), fare);
  };
  const create = () => userEvent.click(within(form()).getByRole('button', { name: 'Create trip' }));

  it('offers every route and bus from the API', async () => {
    signInAs('admin');
    renderApp(paths.adminNewTrip());
    expect(screen.getByText('Loading routes and buses…')).toBeInTheDocument();
    await screen.findByRole('form', { name: 'New trip' });
    const options = (label) =>
      within(within(form()).getByLabelText(label))
        .getAllByRole('option')
        .map((option) => option.textContent);
    expect(options('Route')).toEqual([
      'Choose a route',
      'Phnom Penh → Battambang',
      'Phnom Penh → Siem Reap',
      'Phnom Penh → Sihanoukville',
      'Siem Reap → Phnom Penh',
    ]);
    expect(options('Bus')).toEqual([
      'Choose a bus',
      'Coastal 02 · 2B-5678 · 30 seats',
      'Express 01 · 2A-1234 · 40 seats',
      'Night Liner · 2C-9012 · 40 seats',
    ]);
  });

  it('creates a trip in Phnom Penh time (+07:00) and opens that day', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/trips');
    const day = shiftDay(todayInPhnomPenh(), 5);
    const { router } = renderApp(paths.adminNewTrip());
    await fillTrip({
      route: 'Phnom Penh → Sihanoukville',
      bus: 'Express 01 · 2A-1234 · 40 seats',
      departure: `${day}T23:30`,
      arrival: `${shiftDay(day, 1)}T04:00`,
      fare: '42000',
    });
    expect(within(form()).getByLabelText('Fare per seat (KHR)')).toHaveAccessibleDescription('42,000 KHR');
    await create();

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      busId: MOCK_BUS_IDS.express,
      routeId: MOCK_ROUTE_IDS.coast,
      departureTime: `${day}T23:30:00+07:00`,
      arrivalTime: `${shiftDay(day, 1)}T04:00:00+07:00`,
      fare: 42000,
    });
    // 23:30 in Phnom Penh is 16:30 UTC the same day: listed under the Phnom Penh day, not the UTC one.
    await waitFor(() => expect(router.state.location.search).toBe(`?date=${day}`));
    expect(await screen.findByText(/^Trip created: Phnom Penh → Sihanoukville/)).toBeInTheDocument();
    const row = await screen.findByRole('row', { name: /^Phnom Penh → Sihanoukville at 23:30/ });
    expect(within(row).getByText('04:00 +1')).toBeInTheDocument();
  });

  it('checks required fields, times and fare before sending anything', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/trips');
    renderApp(paths.adminNewTrip());
    await fillTrip({ departure: '2020-01-01T08:00', arrival: '2019-12-31T08:00', fare: '0' });
    await create();
    expect(within(form()).getByLabelText('Route')).toHaveAccessibleDescription('Choose a route.');
    expect(within(form()).getByLabelText('Bus')).toHaveAccessibleDescription('Choose a bus.');
    expect(within(form()).getByLabelText('Departure')).toHaveAccessibleDescription('Must be in the future.');
    expect(within(form()).getByLabelText('Arrival (optional)')).toHaveAccessibleDescription('Must be after departure.');
    expect(within(form()).getByLabelText('Fare per seat (KHR)')).toHaveAccessibleDescription(
      'Enter a whole number of riel above 0.',
    );
    expect(bodies).toEqual([]);
  });

  it('rejects a fare with decimals and an empty departure', async () => {
    signInAs('admin');
    const bodies = recordBodies('POST', '/api/schedule/trips');
    renderApp(paths.adminNewTrip());
    await fillTrip({ route: 'Phnom Penh → Siem Reap', bus: 'Night Liner · 2C-9012 · 40 seats', fare: '12.5' });
    await create();
    expect(within(form()).getByLabelText('Departure')).toHaveAccessibleDescription(
      'Enter the departure date and time.',
    );
    expect(within(form()).getByLabelText('Fare per seat (KHR)')).toHaveAccessibleDescription(
      'Enter a whole number of riel above 0.',
    );
    expect(bodies).toEqual([]);
  });

  it('shows server field errors under their fields (e.g. a bus deleted meanwhile)', async () => {
    signInAs('admin');
    renderApp(paths.adminNewTrip());
    await fillTrip({
      route: 'Phnom Penh → Siem Reap',
      bus: 'Night Liner · 2C-9012 · 40 seats',
      departure: `${shiftDay(todayInPhnomPenh(), 3)}T09:00`,
      fare: '30000',
    });
    mockDb().buses = mockDb().buses.filter((bus) => bus.busId !== MOCK_BUS_IDS.night);
    await create();
    await waitFor(() => expect(within(form()).getByLabelText('Bus')).toHaveAccessibleDescription('Bus not found.'));
  });

  it('asks for a route or a bus first when there is none', async () => {
    signInAs('admin');
    server.use(http.get('*/api/schedule/routes', () => HttpResponse.json({ data: [] })));
    const { unmount } = renderApp(paths.adminNewTrip());
    expect(await screen.findByRole('heading', { name: 'Add a route first' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to routes' })).toHaveAttribute('href', '/admin/routes');
    unmount();

    server.resetHandlers();
    server.use(http.get('*/api/schedule/buses', () => HttpResponse.json({ data: [] })));
    renderApp(paths.adminNewTrip());
    expect(await screen.findByRole('heading', { name: 'Add a bus first' })).toBeInTheDocument();
  });

  it('shows a load error with retry', async () => {
    signInAs('admin');
    failWith503('get', '*/api/schedule/buses');
    renderApp(paths.adminNewTrip());
    expect(await screen.findByText('schedule-service is not available.')).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('form', { name: 'New trip' })).toBeInTheDocument();
  });
});

describe('trip bookings page', () => {
  it('shows the trip and every booking with passenger, phone, seats, total and status', async () => {
    signInAs('admin');
    renderApp(paths.adminTripBookings(MOCK_TRIP_IDS.siemReap));
    expect(await screen.findByRole('heading', { level: 1, name: 'Phnom Penh → Siem Reap' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Bookings on this trip' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'BK-9KX3TM',
      'BK-C6WQ8R',
      'BK-4H7N2P',
    ]);
    const confirmed = rows[2];
    expect(within(confirmed).getByText('Chan Sophea')).toBeInTheDocument();
    expect(within(confirmed).getByText('098765432')).toBeInTheDocument();
    expect(within(confirmed).getByText('1, 2, 3')).toBeInTheDocument();
    expect(within(confirmed).getByText('150,000 KHR')).toBeInTheDocument();
    expect(within(confirmed).getByText('Confirmed')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText('3 of 40')).toBeInTheDocument(); // confirmed seats
    expect(screen.getByRole('link', { name: 'Back to trips' })).toHaveAttribute(
      'href',
      paths.adminTrips({ date: dayOf(MOCK_TRIP_IDS.siemReap) }),
    );
  });

  it('shows an empty list, and no cancel action, for a cancelled trip nobody booked', async () => {
    signInAs('admin');
    renderApp(paths.adminTripBookings(MOCK_TRIP_IDS.cancelled));
    expect(await screen.findByRole('heading', { name: 'No bookings yet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel trip' })).not.toBeInTheDocument();
  });

  it('cancels the trip from its page (red button only inside the dialog)', async () => {
    signInAs('admin');
    renderApp(paths.adminTripBookings(MOCK_TRIP_IDS.coast));
    const open = await screen.findByRole('button', { name: 'Cancel trip' });
    expect(open).not.toHaveClass('button--danger');
    await userEvent.click(open);
    const dialog = screen.getByRole('alertdialog');
    await within(dialog).findByText(/^1 confirmed booking \(2 seats\) will stay confirmed/);
    expect(within(dialog).getByRole('button', { name: 'Yes, cancel trip' })).toHaveClass('button--danger');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel trip' }));
    expect(await screen.findByText('Trip cancelled. It can no longer be booked.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel trip' })).not.toBeInTheDocument();
    expect(tripById(MOCK_TRIP_IDS.coast).status).toBe('CANCELLED');
  });

  it('says when the trip does not exist, without asking for its bookings', async () => {
    signInAs('admin');
    const requests = recordAdminRequests();
    renderApp(paths.adminTripBookings('00000000-0000-4000-8000-000000000000'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip not found' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('shows a bookings load error with retry', async () => {
    signInAs('admin');
    failWith503('get', '*/api/bookings/trips/:tripId');
    renderApp(paths.adminTripBookings(MOCK_TRIP_IDS.siemReap));
    expect(await screen.findByText('schedule-service is not available.')).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Bookings on this trip' })).toBeInTheDocument();
  });
});

describe('bookings page', () => {
  it('picks a day, then a trip, and shows its bookings', async () => {
    signInAs('admin');
    const date = dayOf(MOCK_TRIP_IDS.siemReap);
    const { router } = renderApp(paths.adminBookings({ date }));
    const trip = await screen.findByRole('combobox', { name: 'Trip' });
    expect(
      within(trip).getByRole('option', { name: /Phnom Penh → Battambang · Express 01 \(cancelled\)/ }),
    ).toBeInTheDocument();
    await userEvent.selectOptions(trip, within(trip).getByRole('option', { name: /08:00 Phnom Penh → Siem Reap/ }));
    expect(router.state.location.search).toBe(`?date=${date}&tripId=${MOCK_TRIP_IDS.siemReap}`);
    const table = await screen.findByRole('table', { name: 'Bookings on this trip' });
    expect(within(table).getByText('Chan Sophea')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open trip' })).toHaveAttribute(
      'href',
      paths.adminTripBookings(MOCK_TRIP_IDS.siemReap),
    );
  });

  it('says so when the trip in the link does not leave on that day', async () => {
    signInAs('admin');
    const date = dayOf(MOCK_TRIP_IDS.siemReap);
    // The coast trip leaves on a different day; the other ID belongs to no trip at all.
    for (const tripId of [MOCK_TRIP_IDS.coast, '00000000-0000-4000-8000-000000000000']) {
      const view = renderApp(paths.adminBookings({ date, tripId }));
      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent('Trip not found on this day');
      expect(within(notice).getByRole('link', { name: 'Look up this trip' })).toHaveAttribute(
        'href',
        paths.adminTripBookings(tripId),
      );
      expect(screen.getByRole('combobox', { name: 'Trip' })).toHaveValue('');
      expect(screen.queryByRole('table')).not.toBeInTheDocument();

      // Choosing a trip of the day replaces the bad one and the notice goes away.
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Trip' }), MOCK_TRIP_IDS.siemReap);
      expect(await screen.findByRole('table', { name: 'Bookings on this trip' })).toBeInTheDocument();
      expect(screen.queryByText('Trip not found on this day')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('shows no warning without a trip in the link', async () => {
    signInAs('admin');
    renderApp(paths.adminBookings({ date: dayOf(MOCK_TRIP_IDS.siemReap) }));
    await screen.findByRole('combobox', { name: 'Trip' });
    expect(screen.queryByText('Trip not found on this day')).not.toBeInTheDocument();
  });

  it('clears the trip when the day changes, and shows an empty day', async () => {
    signInAs('admin');
    const { router } = renderApp(
      paths.adminBookings({ date: dayOf(MOCK_TRIP_IDS.siemReap), tripId: MOCK_TRIP_IDS.siemReap }),
    );
    await screen.findByRole('table', { name: 'Bookings on this trip' });
    fireEvent.change(screen.getByLabelText('Departure day (Phnom Penh)'), { target: { value: '2031-05-10' } });
    expect(await screen.findByRole('heading', { name: 'No trips on this day' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?date=2031-05-10');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
