import { useCallback, useState } from 'react';

export function useFormErrors() {
  const [clientErrors, setClientErrors] = useState({});
  const [serverErrors, setServerErrors] = useState({});

  const fieldError = (field) => clientErrors[field] ?? serverErrors[field];

  const clearField = useCallback((field) => {
    setClientErrors(({ [field]: _removed, ...rest }) => rest);
    setServerErrors(({ [field]: _removed, ...rest }) => rest);
  }, []);

  const setFromServer = useCallback((details) => {
    const strings = Object.fromEntries(
      Object.entries(details ?? {}).filter(([, message]) => typeof message === 'string'),
    );
    setServerErrors(strings);
  }, []);

  return { fieldError, setClientErrors, setServerErrors: setFromServer, clearField };
}
