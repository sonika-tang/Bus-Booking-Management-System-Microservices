import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from './useAuth.js';
import { useFormErrors } from './useFormErrors.js';
import { normalisePhone, validateRegistration } from './validation.js';
import { isBookingContinuation, redirectAfterLogin } from './roles.js';
import { AccountCreatedLoginError } from './errors.js';
import { FormField } from '../../components/FormField.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Notice } from '../../components/Notice.jsx';
import { Icon } from '../../components/Icon.jsx';
import { isApiError } from '../../api/ApiError.js';
import { paths } from '../../app/paths.js';

const EMPTY = { fullName: '', email: '', phone: '', password: '', confirmPassword: '' };
const FIELDS = Object.keys(EMPTY);

function fieldDetails(details) {
  return Object.fromEntries(
    Object.entries(details ?? {}).filter(([field, message]) => FIELDS.includes(field) && typeof message === 'string'),
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from;

  const [values, setValues] = useState(EMPTY);
  const [error, setError] = useState(null); // only errors that belong to no field
  const [emailTaken, setEmailTaken] = useState(null); // EMAIL_TAKEN message, shown with a login link
  const [submitting, setSubmitting] = useState(false);
  const [summaryFocus, setSummaryFocus] = useState(0);
  const summaryRef = useRef(null);
  const { fieldError, setClientErrors, setServerErrors, clearField } = useFormErrors();

  const errorFor = (name) => {
    if (name === 'email' && emailTaken) {
      return (
        <>
          {`${emailTaken} `}
          <Link to={paths.login()} state={{ from, email: values.email.trim() }}>
            Log in instead
          </Link>
        </>
      );
    }
    return fieldError(name);
  };
  const invalidCount = FIELDS.filter((name) => errorFor(name)).length;

  useEffect(() => {
    if (summaryFocus) summaryRef.current?.focus();
  }, [summaryFocus]);

  const onChange = (event) => {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    clearField(name);
    if (name === 'email') setEmailTaken(null);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    setEmailTaken(null);
    const errors = validateRegistration(values);
    setClientErrors(errors);
    setServerErrors({});
    if (Object.keys(errors).length) {
      setSummaryFocus((count) => count + 1);
      return;
    }

    setSubmitting(true);
    const email = values.email.trim();
    try {
      const user = await register({
        fullName: values.fullName.trim(),
        email,
        phone: normalisePhone(values.phone),
        password: values.password,
      });
      navigate(redirectAfterLogin(from, user.role), { replace: true });
    } catch (caught) {
      setSubmitting(false);
      if (caught instanceof AccountCreatedLoginError) {
        navigate(paths.login(), { replace: true, state: { from, registered: true, email } });
        return;
      }
      const details = isApiError(caught, 'VALIDATION_ERROR') ? fieldDetails(caught.details) : {};
      if (Object.keys(details).length) {
        setServerErrors(details);
        setSummaryFocus((count) => count + 1);
      } else if (isApiError(caught, 'EMAIL_TAKEN')) {
        setEmailTaken(caught.message);
        setSummaryFocus((count) => count + 1);
      } else {
        setError(caught);
      }
    }
  };

  const field = (name, props) => (
    <FormField
      name={name}
      value={values[name]}
      onChange={onChange}
      disabled={submitting}
      error={errorFor(name)}
      {...props}
    />
  );

  return (
    <section className="auth">
      <div className="auth__inner">
        <div className="auth-card auth-card--wide">
          <div className="auth-card__header">
            <h1 className="auth-card__title">Create your account</h1>
            <p className="auth-card__subtitle">Register as a passenger to book seats.</p>
          </div>
          {isBookingContinuation(from) && (
            <Notice tone="info">Create an account to continue your booking. Your seat choice is kept.</Notice>
          )}
          {invalidCount > 0 && (
            <div ref={summaryRef} className="alert alert--error auth-summary" role="alert" tabIndex={-1}>
              <Icon name="error" className="alert__icon" />
              <p className="alert__title alert__content">
                {invalidCount === 1
                  ? 'Please fix the field marked below.'
                  : `Please fix the ${invalidCount} fields marked below.`}
              </p>
            </div>
          )}
          <ErrorMessage error={error} />
          <form className="auth-form" onSubmit={onSubmit} noValidate>
            {field('fullName', { label: 'Full name', autoComplete: 'name', placeholder: 'e.g. Sok Dara' })}
            {field('email', { label: 'Email', type: 'email', autoComplete: 'email' })}
            {field('phone', {
              label: 'Phone number',
              type: 'tel',
              autoComplete: 'tel',
              inputMode: 'tel',
              placeholder: '012 345 678 or +855 12 345 678',
              hint: 'Used on your ticket. 8 to 15 digits.',
            })}
            <div className="auth-form__row">
              {field('password', {
                label: 'Password',
                type: 'password',
                autoComplete: 'new-password',
                revealable: true,
                hint: 'At least 8 characters.',
              })}
              {field('confirmPassword', {
                label: 'Confirm password',
                type: 'password',
                autoComplete: 'new-password',
                revealable: true,
              })}
            </div>
            <button type="submit" className="button button--block auth-form__submit" disabled={submitting}>
              {submitting && <span className="auth-spinner" aria-hidden="true" />}
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>
          <p className="auth-card__footer">
            Already have an account?{' '}
            <Link to={paths.login()} state={{ from }}>
              Log in
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
