import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { useFormErrors } from './useFormErrors.js';
import { normalisePhone, validateRegistration } from './validation.js';
import { redirectAfterLogin } from './roles.js';
import { FormField } from '../../components/FormField.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { isApiError } from '../../api/ApiError.js';
import { paths } from '../../app/paths.js';

const EMPTY = { fullName: '', email: '', phone: '', password: '', confirmPassword: '' };

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [values, setValues] = useState(EMPTY);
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
    const errors = validateRegistration(values);
    setClientErrors(errors);
    setServerErrors({});
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    try {
      const user = await register({
        fullName: values.fullName.trim(),
        email: values.email.trim(),
        phone: normalisePhone(values.phone),
        password: values.password,
      });
      navigate(redirectAfterLogin(location.state?.from, user.role), { replace: true });
    } catch (caught) {
      if (isApiError(caught, 'VALIDATION_ERROR')) setServerErrors(caught.details);
      if (isApiError(caught, 'EMAIL_TAKEN')) setServerErrors({ email: caught.message });
      setError(caught);
      setSubmitting(false);
    }
  };

  const field = (name, props) => (
    <FormField name={name} value={values[name]} onChange={onChange} error={fieldError(name)} {...props} />
  );

  return (
    <section className="page container">
      <div className="card form-card">
        <h1>Create an account</h1>
        <p className="muted">Register as a passenger to book seats.</p>
        <ErrorMessage error={error} />
        <form className="form" onSubmit={onSubmit} noValidate>
          {field('fullName', { label: 'Full name', autoComplete: 'name' })}
          {field('email', { label: 'Email', type: 'email', autoComplete: 'email' })}
          {field('phone', {
            label: 'Phone number',
            type: 'tel',
            autoComplete: 'tel',
            inputMode: 'tel',
            hint: 'Used on your ticket. 8 to 15 digits.',
          })}
          {field('password', {
            label: 'Password',
            type: 'password',
            autoComplete: 'new-password',
            hint: 'At least 8 characters.',
          })}
          {field('confirmPassword', {
            label: 'Confirm password',
            type: 'password',
            autoComplete: 'new-password',
          })}
          <button type="submit" className="button button--block" disabled={submitting}>
            {submitting ? 'Creating account…' : 'Create account'}
          </button>
        </form>
        <p className="form-footer">
          Already registered?{' '}
          <Link to={paths.login()} state={location.state}>
            Sign in
          </Link>
        </p>
      </div>
    </section>
  );
}
