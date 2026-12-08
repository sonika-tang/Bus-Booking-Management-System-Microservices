export class ApiError extends Error {
  constructor({ status, code, message, details = null, requestId = null }) {
    super(message);
    this.name = 'ApiError';
    this.status = status; // HTTP status, or 0 when the server could not be reached
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export const NETWORK_ERROR = 'NETWORK_ERROR';

export function isApiError(error, code) {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

// Worth retrying on its own (polling keeps going): no response, or a 5xx such as DEPENDENCY_UNAVAILABLE.
export function isTransientError(error) {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500);
}
