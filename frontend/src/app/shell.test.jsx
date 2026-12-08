import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp } from '../test/renderApp.jsx';
import { signInAs } from '../test/auth.js';

describe('app shell', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('renders the home page inside the passenger layout', async () => {
    renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: /book your bus seat/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Domnaer' })).toHaveAttribute('href', '/');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: 'Search Trips' })).toHaveAttribute('href', '/trips');
    // Role links only appear once the visitor has logged in.
    expect(within(nav).queryByRole('link', { name: 'My Bookings' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('offers Log in and Register to a signed-out visitor', async () => {
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Register' })).toHaveAttribute('href', '/register');
    expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
  });

  it('shows the passenger their initials, name, bookings link and logout', async () => {
    signInAs('passenger');
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'My Bookings' })).toHaveAttribute('href', '/bookings');
    expect(within(nav).queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    expect(screen.getByText('SD')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Sok Dara')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('shows the admin an Admin link instead of My Bookings', async () => {
    signInAs('admin');
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin');
    expect(within(nav).queryByRole('link', { name: 'My Bookings' })).not.toBeInTheDocument();
  });

  it('shows the demo banner only when the API is mocked', async () => {
    vi.stubEnv('VITE_API_MOCKS', 'true');
    const { unmount } = renderApp('/');
    expect(await screen.findByRole('note')).toHaveTextContent(/demo mode/i);
    unmount();

    vi.stubEnv('VITE_API_MOCKS', 'false');
    renderApp('/');
    await screen.findByRole('heading', { level: 1, name: /book your bus seat/i });
    expect(screen.queryByText(/demo mode/i)).not.toBeInTheDocument();
  });

  it('shows the demo banner in the admin area too', async () => {
    vi.stubEnv('VITE_API_MOCKS', 'true');
    signInAs('admin');
    renderApp('/admin/buses');
    expect(await screen.findByRole('note')).toHaveTextContent(/demo mode/i);
  });

  it('has a footer with links and contact details', async () => {
    renderApp('/');
    const footer = await screen.findByRole('contentinfo');
    const links = within(footer).getByRole('navigation', { name: 'Links' });
    expect(within(links).getByRole('link', { name: 'Search Trips' })).toHaveAttribute('href', '/trips');
    expect(within(links).queryByRole('link', { name: 'My Bookings' })).not.toBeInTheDocument();
    expect(within(footer).getByText('support@domnaer.example')).toBeInTheDocument();
  });

  it('links passengers, and only passengers, to My Bookings in the footer', async () => {
    signInAs('passenger');
    const { unmount } = renderApp('/');
    let links = within(await screen.findByRole('contentinfo')).getByRole('navigation', { name: 'Links' });
    expect(within(links).getByRole('link', { name: 'Search Trips' })).toHaveAttribute('href', '/trips');
    expect(within(links).getByRole('link', { name: 'My Bookings' })).toHaveAttribute('href', '/bookings');
    unmount();

    signInAs('admin');
    renderApp('/admin/buses');
    links = within(await screen.findByRole('contentinfo')).getByRole('navigation', { name: 'Links' });
    expect(within(links).getByRole('link', { name: 'Search Trips' })).toHaveAttribute('href', '/trips');
    expect(within(links).queryByRole('link', { name: 'My Bookings' })).not.toBeInTheDocument();
  });

  it.each([
    ['/trips', /find a trip/i],
    ['/trips/8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20', /choose your seats/i],
    ['/admin/buses', /buses/i],
  ])('registers %s', async (path, heading) => {
    if (path.startsWith('/admin')) signInAs('admin');
    renderApp(path);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });

  it('shows the seat-conflict notice on seat selection', async () => {
    renderApp('/trips/8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20?conflict=14,15');
    expect(await screen.findByText(/seats 14, 15 were just taken/i)).toBeInTheDocument();
  });

  it('shows a not-found page for unknown paths', async () => {
    renderApp('/no-such-page');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByText('404 · NOT FOUND')).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(within(main).getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    expect(within(main).getByRole('link', { name: 'Search trips' })).toHaveAttribute('href', '/trips');
  });

  it('is English only, with no language switcher', async () => {
    renderApp('/');
    await screen.findByRole('heading', { level: 1, name: /book your bus seat/i });
    expect(screen.queryByRole('group', { name: /language/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /english/i })).not.toBeInTheDocument();
  });
});
