import { Icon } from './Icon.jsx';

/** Title shown for each contract error code; the API's own message is shown under it. */
const TITLES = {
  VALIDATION_ERROR: 'Please check the highlighted fields',
  UNAUTHORIZED: 'Please log in to continue',
  INVALID_CREDENTIALS: 'Incorrect email or password',
  FORBIDDEN: 'You do not have access to this',
  NOT_FOUND: 'Not found',
  EMAIL_TAKEN: 'This email is already registered',
  SEAT_CONFLICT: 'Some seats are no longer available',
  TRIP_NOT_BOOKABLE: 'This trip can no longer be booked',
  BOOKING_NOT_PAYABLE: 'This booking can no longer be paid',
  BOOKING_NOT_CANCELLABLE: 'This booking cannot be cancelled',
  INVALID_STATUS_CHANGE: 'This change is not allowed',
  DEPENDENCY_UNAVAILABLE: 'The service is temporarily unavailable',
  INTERNAL_ERROR: 'Unexpected server error',
  NETWORK_ERROR: 'No connection to the server',
};

function fieldMessages(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];
  return Object.entries(details).filter(([, message]) => typeof message === 'string');
}

export function ErrorMessage({ error, title, onRetry, showFields = false, children }) {
  if (!error) return null;
  const heading = title ?? TITLES[error.code] ?? 'Something went wrong';
  const fields = showFields ? fieldMessages(error.details) : [];

  return (
    <div className="alert alert--error" role="alert">
      <Icon name="error" className="alert__icon" />
      <div className="alert__content">
        <p className="alert__title">{heading}</p>
        {error.message && error.message !== heading && <p className="alert__body">{error.message}</p>}
        {fields.length > 0 && (
          <ul className="alert__list">
            {fields.map(([field, message]) => (
              <li key={field}>
                <strong>{field}</strong>: {message}
              </li>
            ))}
          </ul>
        )}
        {children}
        {(onRetry || error.requestId) && (
          <div className="alert__footer">
            {onRetry && (
              <button type="button" className="button button--secondary button--small" onClick={onRetry}>
                Try again
              </button>
            )}
            {error.requestId && <small className="muted">{`Support reference: ${error.requestId}`}</small>}
          </div>
        )}
      </div>
    </div>
  );
}
