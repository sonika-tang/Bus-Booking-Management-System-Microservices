import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { useFormErrors } from './useFormErrors.js';
import { validateLogin } from './validation.js';
import { isBookingContinuation, redirectAfterLogin } from './roles.js';
import { AuthIcon } from './AuthIcon.jsx';
import { FormField } from '../../components/FormField.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { isApiError } from '../../api/ApiError.js';
import { paths } from '../../app/paths.js';

const BENEFITS = [
  { icon: 'ticket', text: 'See every booking and its status in one place' },
  { icon: 'qr', text: 'Continue an unpaid KHQR payment' },
  { icon: 'shield', text: 'Your name and phone go on the ticket automatically' },
];

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // from: the protected page that asked for a login. registered/email: set by the register page.
  const { from, expired, registered, email: registeredEmail } = location.state ?? {};

  const [values, setValues] = useState({ email: registeredEmail ?? '', password: '' });
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const { fieldError, setClientErrors, setServerErrors, clearField } = useFormErrors();

  const onChange = (event) => {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    clearField(name);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    const errors = validateLogin(values);
    setClientErrors(errors);
    setServerErrors({});
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    try {
      const user = await login({ email: values.email.trim(), password: values.password });
      navigate(redirectAfterLogin(from, user.role), { replace: true });
    } catch (caught) {
      if (isApiError(caught, 'VALIDATION_ERROR')) setServerErrors(caught.details);
      setError(caught);
      setSubmitting(false);
    }
  };

  return (
    <section className="auth">
      <div className="auth__inner auth__inner--split">
        <div className="auth-card">
          <div className="auth-card__header">
            <h1 className="auth-card__title">Log in</h1>
            <p className="auth-card__subtitle">Book seats and manage your trips.</p>
          </div>
          {expired && <Notice tone="warning">Your session has expired. Please log in again.</Notice>}
          {registered && <Notice tone="success">Account created. Log in to continue.</Notice>}
          {isBookingContinuation(from) && (
            <Notice tone="info">Log in to continue your booking. Your seat choice is kept.</Notice>
          )}
          <ErrorMessage error={error} />
          <form className="auth-form" onSubmit={onSubmit} noValidate>
            <FormField
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              value={values.email}
              onChange={onChange}
              disabled={submitting}
              error={fieldError('email')}
            />
            <FormField
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              revealable
              value={values.password}
              onChange={onChange}
              disabled={submitting}
              error={fieldError('password')}
            />
            <button type="submit" className="button button--block auth-form__submit" disabled={submitting}>
              {submitting && <span className="auth-spinner" aria-hidden="true" />}
              {submitting ? 'Logging in…' : 'Log in'}
            </button>
          </form>
          <p className="auth-card__footer">
            New here?{' '}
            <Link to={paths.register()} state={{ from }}>
              Create an account
            </Link>
          </p>
        </div>

        <aside className="auth__intro" aria-labelledby="login-intro-title">
          <h2 id="login-intro-title" className="auth__intro-title">
            Log in to book faster
          </h2>
          <p className="auth__intro-text">One account keeps your seats, payments and tickets together.</p>
          <ul className="auth__benefits">
            {BENEFITS.map((benefit) => (
              <li key={benefit.icon} className="auth__benefit">
                <span className="auth__benefit-icon">
                  <AuthIcon name={benefit.icon} />
                </span>
                {benefit.text}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}
