import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { useFormErrors } from './useFormErrors.js';
import { validateLogin } from './validation.js';
import { redirectAfterLogin } from './roles.js';
import { FormField } from '../../components/FormField.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { isApiError } from '../../api/ApiError.js';
import { paths } from '../../app/paths.js';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { from, expired } = location.state ?? {};

  const [values, setValues] = useState({ email: '', password: '' });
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
    <section className="page container">
      <div className="card form-card">
        <h1>Sign in</h1>
        <p className="muted">Welcome back. Sign in to book and manage your trips.</p>
        {expired && <Notice tone="warning">Your session has expired. Please sign in again.</Notice>}
        <ErrorMessage error={error} />
        <form className="form" onSubmit={onSubmit} noValidate>
          <FormField
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={onChange}
            error={fieldError('email')}
          />
          <FormField
            label="Password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={values.password}
            onChange={onChange}
            error={fieldError('password')}
          />
          <button type="submit" className="button button--block" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="form-footer">
          New here?{' '}
          <Link to={paths.register()} state={location.state}>
            Create an account
          </Link>
        </p>
      </div>
    </section>
  );
}
