import { useId, useState } from 'react';

function EyeIcon({ crossed }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
      {crossed && <path d="M4 4l16 16" />}
    </svg>
  );
}

/**
 * A labelled input with its hint or error underneath.
 * `revealable` (password fields): adds a show/hide toggle inside the field.
 */
export function FormField({ label, error, hint, id, revealable = false, type, ...inputProps }) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const [revealed, setRevealed] = useState(false);

  const input = (
    <input
      id={inputId}
      className="field__input"
      type={revealable && revealed ? 'text' : type}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
      {...inputProps}
    />
  );

  return (
    <div className={error ? 'field field--invalid' : 'field'}>
      <label className="field__label" htmlFor={inputId}>
        {label}
      </label>
      {revealable ? (
        <div className="field__control">
          {input}
          <button
            type="button"
            className="field__reveal"
            aria-label={`Show ${label.toLowerCase()}`}
            aria-pressed={revealed}
            aria-controls={inputId}
            disabled={inputProps.disabled}
            onClick={() => setRevealed((value) => !value)}
          >
            <EyeIcon crossed={revealed} />
          </button>
        </div>
      ) : (
        input
      )}
      {hint && !error && (
        <small id={hintId} className="field__hint">
          {hint}
        </small>
      )}
      {error && (
        <small id={errorId} className="field__error">
          {error}
        </small>
      )}
    </div>
  );
}
