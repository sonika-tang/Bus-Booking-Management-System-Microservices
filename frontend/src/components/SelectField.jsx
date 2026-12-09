import { useId } from 'react';

/**
 * A labelled dropdown with its hint or error underneath; the <select> twin of FormField.
 * A native <select>, so the keyboard, screen readers and phone pickers all work as people expect.
 *
 * `options`: strings, or { value, label, disabled? } objects.
 * `placeholder`: a first, unselectable option shown while nothing is chosen (value "").
 * Everything else (name, value, onChange, disabled, required, …) goes to the <select>.
 */
export function SelectField({ label, error, hint, id, options = [], placeholder, ...selectProps }) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;

  return (
    <div className={error ? 'field field--invalid' : 'field'}>
      <label className="field__label" htmlFor={selectId}>
        {label}
      </label>
      <select
        id={selectId}
        className="field__input field__select"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        {...selectProps}
      >
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((option) => {
          const { value, label: text = value, disabled } = typeof option === 'string' ? { value: option } : option;
          return (
            <option key={value} value={value} disabled={disabled}>
              {text}
            </option>
          );
        })}
      </select>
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
