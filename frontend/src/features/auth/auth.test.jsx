import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { getSession } from '../../api/session.js';
import { redirectAfterLogin } from './roles.js';
import { validateRegistration } from './validation.js';

async function fillLogin(email, password) {
  await userEvent.type(await screen.findByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('registration', () => {
  it('registers, signs in, and stays signed in after a refresh', async () => {
    const first = renderApp('/register');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Kem Sokha');
    await userEvent.type(screen.getByLabelText('Email'), 'Sokha@Example.com');
    await userEvent.type(screen.getByLabelText('Phone number'), '+855 12 345 678');
    await userEvent.type(screen.getByLabelText('Password'), 'secret-pass');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Signed in as Kem Sokha')).toBeInTheDocument();
    expect(first.router.state.location.pathname).toBe('/');
    expect(getSession().user).toMatchObject({ email: 'sokha@example.com', phone: '85512345678', role: 'PASSENGER' });

    // A refresh: a brand-new app instance reads the stored session.
    first.unmount();
    renderApp('/bookings');
    expect(await screen.findByText('Signed in as Kem Sokha')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'My bookings' })).toBeInTheDocument();
  });

  it('checks fields before calling the API', async () => {
    renderApp('/register');
    await userEvent.type(await screen.findByLabelText('Phone number'), '12ab');
    await userEvent.type(screen.getByLabelText('Password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getAllByText('This field is required.')).toHaveLength(2);
    expect(screen.getByText('Enter 8 to 15 digits. Spaces and + are allowed.')).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('shows EMAIL_TAKEN from the API on the email field', async () => {
    renderApp('/register');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Sok Dara');
    await userEvent.type(screen.getByLabelText('Email'), 'dara@example.com');
    await userEvent.type(screen.getByLabelText('Phone number'), '012345678');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This email is already registered');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows the API validation details next to each field', async () => {
    server.use(
      http.post('*/api/auth/register', () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid input.',
              details: { fullName: 'Must be at most 255 characters.' },
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp('/register');
    await userEvent.type(await screen.findByLabelText('Full name'), 'A Name');
    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com');
    await userEvent.type(screen.getByLabelText('Phone number'), '012345678');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Must be at most 255 characters.')).toBeInTheDocument();
  });
});

describe('login', () => {
  it('shows the API message for wrong credentials and stays on the page', async () => {
    const { router } = renderApp('/login');
    await fillLogin('dara@example.com', 'wrong-password');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Incorrect email or password');
    expect(alert).toHaveTextContent('Email or password is incorrect.');
    expect(router.state.location.pathname).toBe('/login');
  });

  it('returns to the protected page that asked for a login', async () => {
    const { router } = renderApp('/bookings');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    await fillLogin('dara@example.com', 'password123');
    await waitFor(() => expect(router.state.location.pathname).toBe('/bookings'));
  });

  it('sends the admin to the admin area', async () => {
    const { router } = renderApp('/login');
    await fillLogin('admin@example.com', 'admin12345');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(await screen.findByRole('heading', { name: 'Admin dashboard' })).toBeInTheDocument();
  });

  it('signs out', async () => {
    signInAs('passenger');
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('keeps signed-in users away from the login page', async () => {
    signInAs('passenger');
    const { router } = renderApp('/login');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('access control', () => {
  it('does not let a passenger open admin pages', async () => {
    signInAs('passenger');
    renderApp('/admin');
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Admin dashboard' })).not.toBeInTheDocument();
  });

  it('does not let an admin open passenger-only pages', async () => {
    signInAs('admin');
    renderApp('/bookings');
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
  });

  it('sends a signed-out visitor to the login page', async () => {
    const { router } = renderApp('/admin');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});

describe('expired session', () => {
  it('returns to login when the stored token has expired', async () => {
    signInAs('passenger', { now: Date.now() - 9 * 60 * 60 * 1000 });
    const { router } = renderApp('/bookings');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(await screen.findByText('Your session has expired. Please sign in again.')).toBeInTheDocument();
  });

  it('returns to login when the API rejects the stored token', async () => {
    signInAs('passenger');
    server.use(
      http.get('*/api/users/me', () =>
        HttpResponse.json(
          { error: { code: 'UNAUTHORIZED', message: 'A valid login token is required.' } },
          { status: 401 },
        ),
      ),
    );
    const { router } = renderApp('/bookings');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(await screen.findByText('Your session has expired. Please sign in again.')).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('returns to login when the token expires while the page is open', async () => {
    signInAs('passenger', { lifetimeSeconds: 1 });
    const { router } = renderApp('/');
    expect(await screen.findByText('Signed in as Sok Dara')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'), { timeout: 3000 });
    expect(router.state.location.state).toMatchObject({ expired: true, from: { pathname: '/' } });
  });
});

describe('auth helpers', () => {
  it('only returns to a page the role may open', () => {
    expect(redirectAfterLogin({ pathname: '/bookings', search: '' }, 'PASSENGER')).toBe('/bookings');
    expect(redirectAfterLogin({ pathname: '/checkout', search: '?tripId=x&seats=1' }, 'PASSENGER')).toBe(
      '/checkout?tripId=x&seats=1',
    );
    expect(redirectAfterLogin({ pathname: '/admin/trips' }, 'PASSENGER')).toBe('/');
    expect(redirectAfterLogin({ pathname: '/bookings' }, 'ADMIN')).toBe('/admin');
    expect(redirectAfterLogin(undefined, 'ADMIN')).toBe('/admin');
  });

  it('mirrors the Identity registration rules', () => {
    const valid = {
      fullName: 'A',
      email: 'a@b.co',
      phone: '+855 12 345 678',
      password: '12345678',
      confirmPassword: '12345678',
    };
    expect(validateRegistration(valid)).toEqual({});
    expect(validateRegistration({ ...valid, phone: '1234567' })).toEqual({ phone: 'Enter 8 to 15 digits. Spaces and + are allowed.' });
    expect(validateRegistration({ ...valid, password: 'é'.repeat(37), confirmPassword: 'é'.repeat(37) })).toEqual({
      password: 'The password is too long.',
    });
    expect(validateRegistration({ ...valid, confirmPassword: 'other' })).toEqual({
      confirmPassword: 'The passwords do not match.',
    });
  });
});
