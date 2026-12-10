import { useState } from 'react';
import { isApiError } from '../../api/ApiError.js';
import { useFormErrors } from '../auth/useFormErrors.js';

/**
 * State for an admin create form whose field names match the API body (name, plateNumber, busId, …).
 *
 * - `validate(values)` -> { field: message } runs first; nothing is sent while it reports errors.
 * - `submit(values)` sends the request. A 400 VALIDATION_ERROR puts each `details` message under its
 *   field; a detail that belongs to no field (such as `route: "This route already exists."`) and any
 *   other error is shown above the form as `formError`.
 * - The form is cleared after a successful submit unless `submit` returns false.
 * - `onAttempt()` runs at the start of every submit attempt, before the local checks, so a page can
 *   clear the feedback of its previous submission (a success message must not sit next to new errors).
 */
export function useAdminForm({ initial, validate, submit, onAttempt }) {
  const [values, setValues] = useState(initial);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const { fieldError, setClientErrors, setServerErrors, clearField } = useFormErrors();
  const fields = Object.keys(initial);

  const onChange = (event) => {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    clearField(name);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    onAttempt?.();
    setFormError(null);
    setServerErrors({});
    const errors = validate(values);
    setClientErrors(errors);
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    try {
      const keep = await submit(values);
      if (keep !== false) setValues(initial);
    } catch (caught) {
      if (isApiError(caught, 'VALIDATION_ERROR') && caught.details && typeof caught.details === 'object') {
        const entries = Object.entries(caught.details).filter(([, message]) => typeof message === 'string');
        const forFields = Object.fromEntries(entries.filter(([field]) => fields.includes(field)));
        const others = entries.filter(([field]) => !fields.includes(field)).map(([, message]) => message);
        setServerErrors(forFields);
        if (others.length) setFormError({ code: caught.code, message: others.join(' '), title: 'Could not save' });
        else if (!Object.keys(forFields).length) setFormError(caught);
      } else {
        setFormError(caught);
      }
    } finally {
      setSubmitting(false);
    }
  };

  /** Props for a FormField or SelectField bound to `name`. */
  const fieldProps = (name) => ({
    name,
    value: values[name],
    onChange,
    disabled: submitting,
    error: fieldError(name),
  });

  return { values, submitting, formError, fieldProps, onSubmit };
}
