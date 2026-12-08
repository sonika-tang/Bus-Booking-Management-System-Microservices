import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp } from '../test/renderApp.jsx';
import { signInAs } from '../test/auth.js';

describe('app shell', () => {
  it('renders the home page inside the passenger layout', async () => {
    renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: /book your bus seat/i })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Menu' });
    expect(within(nav).getByRole('link', { name: 'Find trips' })).toHaveAttribute('href', '/trips');
    expect(within(nav).getByRole('link', { name: 'My bookings' })).toHaveAttribute('href', '/bookings');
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
  });

  it('is English only, with no language switcher', async () => {
    renderApp('/');
    await screen.findByRole('heading', { level: 1, name: /book your bus seat/i });
    expect(screen.queryByRole('group', { name: /language/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /english/i })).not.toBeInTheDocument();
  });
});
