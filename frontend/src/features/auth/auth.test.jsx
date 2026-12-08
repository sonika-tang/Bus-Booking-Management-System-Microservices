import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { renderApp } from '../../test/renderApp.jsx';
import { signInAs } from '../../test/auth.js';
import { getSession } from '../../api/session.js';
import { isBookingContinuation, redirectAfterLogin } from './roles.js';
import { validateRegistration } from './validation.js';
import { paths } from '../../app/paths.js';
import { MOCK_TRIP_IDS } from '../../mocks/fixtures.js';

/** The header's account name: avatar initials are decorative, "Logged in as" is for screen readers. */
function findLoggedInAs(name) {
  return screen.findByText((_, element) => element?.classList.contains('account__name') && element.textContent === `Logged in as ${name}`);
}

async function fillLogin(email, password) {
  await userEvent.type(await screen.findByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
}

async function fillRegistration({ fullName = 'Kem Sokha', email = 'sokha@example.com', phone = '012345678', password = 'secret-pass' } = {}) {
  await userEvent.type(await screen.findByLabelText('Full name'), fullName);
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Phone number'), phone);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.type(screen.getByLabelText('Confirm password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('registration', () => {
  it('registers, logs in, and stays logged in after a refresh', async () => {
    const first = renderApp('/register');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Kem Sokha');
    await userEvent.type(screen.getByLabelText('Email'), 'Sokha@Example.com');
    await userEvent.type(screen.getByLabelText('Phone number'), '+855 12 345 678');
    await userEvent.type(screen.getByLabelText('Password'), 'secret-pass');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await findLoggedInAs('Kem Sokha')).toBeInTheDocument();
    expect(first.router.state.location.pathname).toBe('/');
    expect(getSession().user).toMatchObject({ email: 'sokha@example.com', phone: '85512345678', role: 'PASSENGER' });

    // A refresh: a brand-new app instance reads the stored session.
    first.unmount();
    renderApp('/bookings');
    expect(await findLoggedInAs('Kem Sokha')).toBeInTheDocument();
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

  it('shows EMAIL_TAKEN on the email field with a "Log in instead" link', async () => {
    const { router } = renderApp('/register');
    await fillRegistration({ fullName: 'Sok Dara', email: 'dara@example.com', password: 'password123' });

    expect(await screen.findByRole('alert')).toHaveTextContent('Please fix the field marked below.');
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription(/This email is already registered\./);

    await userEvent.click(screen.getByRole('link', { name: 'Log in instead' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(screen.getByLabelText('Email')).toHaveValue('dara@example.com');
    expect(screen.queryByText('Account created. Log in to continue.')).not.toBeInTheDocument();
  });

  it('summarises the invalid fields, focuses the summary and updates the count', async () => {
    renderApp('/register');
    await userEvent.click(await screen.findByRole('button', { name: 'Create account' }));

    const summary = screen.getByRole('alert');
    expect(summary).toHaveTextContent('Please fix the 4 fields marked below.'); // confirm is empty like the password
    expect(summary).toHaveFocus();

    await userEvent.type(screen.getByLabelText('Full name'), 'Kem Sokha');
    expect(screen.getByRole('alert')).toHaveTextContent('Please fix the 3 fields marked below.');
  });

  it('sends the user to log in when the account was created but the automatic login failed', async () => {
    server.use(
      http.post(
        '*/api/auth/login',
        () =>
          HttpResponse.json(
            { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'The service is temporarily unavailable.' } },
            { status: 503 },
          ),
        { once: true },
      ),
    );
    const { router } = renderApp('/register');
    await fillRegistration();

    // Not left on the form, where submitting again would only answer EMAIL_TAKEN.
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(await screen.findByText('Account created. Log in to continue.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('sokha@example.com');
    expect(getSession()).toBeNull();

    // The account really exists: logging in now works.
    await userEvent.type(screen.getByLabelText('Password'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await findLoggedInAs('Kem Sokha')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('keeps the booking to continue when the registration is asked for during checkout', async () => {
    const checkout = paths.checkout(MOCK_TRIP_IDS.siemReap, [14, 15]);
    const { router } = renderApp(checkout);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    await userEvent.click(screen.getByRole('link', { name: 'Create an account' }));
    expect(await screen.findByText('Create an account to continue your booking. Your seat choice is kept.')).toBeInTheDocument();

    await fillRegistration();
    await waitFor(() => expect(router.state.location.pathname).toBe('/checkout'));
    expect(router.state.location.search).toBe(`?tripId=${MOCK_TRIP_IDS.siemReap}&seats=14,15`);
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

  it('shows a local phone example and toggles each password field on its own', async () => {
    renderApp('/register');
    expect(await screen.findByLabelText('Phone number')).toHaveAttribute('placeholder', '012 345 678');
    const password = screen.getByLabelText('Password');
    const confirm = screen.getByLabelText('Confirm password');
    const showPassword = screen.getByRole('button', { name: 'Show password' });
    const showConfirm = screen.getByRole('button', { name: 'Show confirm password' });
    expect(showPassword).toHaveAttribute('type', 'button');
    expect(showConfirm).toHaveAttribute('type', 'button');

    await userEvent.click(showPassword);
    expect(password).toHaveAttribute('type', 'text');
    expect(confirm).toHaveAttribute('type', 'password');

    await userEvent.click(showConfirm);
    await userEvent.click(showPassword);
    expect(password).toHaveAttribute('type', 'password');
    expect(confirm).toHaveAttribute('type', 'text');
    expect(showConfirm).toHaveAttribute('aria-pressed', 'true');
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

  it('shows the booking continuation notice only when a login interrupts checkout', async () => {
    const first = renderApp(paths.checkout(MOCK_TRIP_IDS.siemReap, [14]));
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/login'));
    expect(screen.getByRole('status')).toHaveTextContent('Log in to continue your booking. Your seat choice is kept.');
    first.unmount();

    const second = renderApp('/bookings');
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/login'));
    expect(screen.queryByText(/continue your booking/)).not.toBeInTheDocument();
  });

  it('shows and hides the password', async () => {
    renderApp('/login');
    const password = await screen.findByLabelText('Password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(password).toHaveAttribute('type', 'password');

    await userEvent.click(toggle);
    expect(password).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(toggle);
    expect(password).toHaveAttribute('type', 'password');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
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

  it('logs out', async () => {
    signInAs('passenger');
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('keeps logged-in users away from the login page', async () => {
    signInAs('passenger');
    const { router } = renderApp('/login');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('access control', () => {
  it('does not let a passenger open admin pages', async () => {
    signInAs('passenger');
    renderApp('/admin');
    expect(await screen.findByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Admin dashboard' })).not.toBeInTheDocument();
  });

  it('does not let an admin open passenger-only pages', async () => {
    signInAs('admin');
    renderApp('/bookings');
    expect(await screen.findByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
    // My bookings and the admin login only make sense for a passenger.
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: 'My bookings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in as administrator' })).not.toBeInTheDocument();
  });

  it('lets a passenger on an admin page switch to the administrator account', async () => {
    signInAs('passenger');
    const { router } = renderApp('/admin/buses');
    expect(await screen.findByText('403 · NO ACCESS')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'My bookings' })).toHaveAttribute('href', '/bookings');

    await userEvent.click(screen.getByRole('button', { name: 'Log in as administrator' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(getSession()).toBeNull();

    await fillLogin('admin@example.com', 'admin12345');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/buses'));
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
    expect(await screen.findByText('Your session has expired. Please log in again.')).toBeInTheDocument();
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
    expect(await screen.findByText('Your session has expired. Please log in again.')).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('returns to login when the token expires while the page is open', async () => {
    signInAs('passenger', { lifetimeSeconds: 1 });
    const { router } = renderApp('/');
    expect(await findLoggedInAs('Sok Dara')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'), { timeout: 3000 });
    expect(router.state.location.state).toMatchObject({ expired: true, from: { pathname: '/' } });
  });
});

describe('server errors', () => {
  const failWith500 = () =>
    HttpResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Something broke on our side.', requestId: '83084d6d1962bd780bfd7dbcc6f69624' } },
      { status: 500 },
    );

  it('shows a friendly login error without the support reference', async () => {
    server.use(http.post('*/api/auth/login', failWith500));
    renderApp('/login');
    await fillLogin('dara@example.com', 'password123');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Unexpected server error');
    expect(alert).not.toHaveTextContent(/support reference|83084d6d/i);
    expect(alert).toHaveAttribute('data-request-id', '83084d6d1962bd780bfd7dbcc6f69624');
  });

  it('shows a friendly registration error without the support reference', async () => {
    server.use(http.post('*/api/auth/register', failWith500));
    renderApp('/register');
    await fillRegistration();
    const alert = await screen.findByText('Unexpected server error');
    const box = alert.closest('[role="alert"]');
    expect(box).not.toHaveTextContent(/support reference|83084d6d/i);
    expect(box).toHaveAttribute('data-request-id', '83084d6d1962bd780bfd7dbcc6f69624');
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

  it('recognises a login asked for during checkout', () => {
    expect(isBookingContinuation({ pathname: '/checkout', search: '?tripId=x&seats=1' })).toBe(true);
    expect(isBookingContinuation({ pathname: '/checkout/abc/pay' })).toBe(true);
    expect(isBookingContinuation({ pathname: '/checkouts' })).toBe(false);
    expect(isBookingContinuation({ pathname: '/bookings' })).toBe(false);
    expect(isBookingContinuation(undefined)).toBe(false);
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
