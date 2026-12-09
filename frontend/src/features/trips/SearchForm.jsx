import { useState } from 'react';
import { SelectField } from '../../components/SelectField.jsx';
import { FormField } from '../../components/FormField.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Icon } from '../../components/Icon.jsx';
import { validateSearch } from './tripSearch.js';

const FIELD_IDS = { origin: 'trip-origin', destination: 'trip-destination', date: 'trip-date' };

export function SearchForm({ initial, initialErrors, today, locations, onSearch }) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState(initialErrors);

  // Cities from the API, plus any city already in the search, so a shared link always shows its route.
  const cities = [...new Set([...(locations.data ?? []), values.origin, values.destination].filter(Boolean))].sort();
  const citiesMissing = !locations.data;
  const placeholder = locations.loading ? 'Loading cities…' : citiesMissing ? 'Cities unavailable' : 'Choose a city';
  const disabled = locations.loading || (Boolean(locations.error) && cities.length === 0);
  // The same city cannot be both ends: it is greyed out in the other dropdown.
  const optionsWithout = (other) => cities.map((city) => ({ value: city, label: city, disabled: city === other }));

  const clearErrors = (...fields) =>
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !fields.includes(field))));

  const onChange = (event) => {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    clearErrors(name, name === 'origin' ? 'destination' : null);
  };

  const swap = () => {
    setValues((current) => ({ ...current, origin: current.destination, destination: current.origin }));
    clearErrors('origin', 'destination');
  };

  const onSubmit = (event) => {
    event.preventDefault();
    const found = validateSearch(values, today);
    setErrors(found);
    const firstInvalid = Object.keys(FIELD_IDS).find((field) => found[field]);
    if (firstInvalid) {
      document.getElementById(FIELD_IDS[firstInvalid])?.focus();
      return;
    }
    onSearch({ origin: values.origin, destination: values.destination, date: values.date });
  };

  return (
    <form className="card trip-search" onSubmit={onSubmit} noValidate aria-label="Search trips">
      {locations.error && (
        <div className="trip-search__alert">
          <ErrorMessage
            error={locations.error}
            title="We couldn't load the list of cities"
            onRetry={locations.reload}
          />
        </div>
      )}
      <div className="trip-search__route">
        <SelectField
          id={FIELD_IDS.origin}
          name="origin"
          label="Departure"
          placeholder={placeholder}
          options={optionsWithout(values.destination)}
          value={values.origin}
          onChange={onChange}
          disabled={disabled}
          error={errors.origin}
        />
        <button
          type="button"
          className="trip-search__swap"
          aria-label="Swap departure and destination"
          onClick={swap}
          disabled={disabled}
        >
          <Icon name="swap" size={18} />
        </button>
        <SelectField
          id={FIELD_IDS.destination}
          name="destination"
          label="Destination"
          placeholder={placeholder}
          options={optionsWithout(values.origin)}
          value={values.destination}
          onChange={onChange}
          disabled={disabled}
          error={errors.destination}
        />
      </div>
      <FormField
        id={FIELD_IDS.date}
        name="date"
        type="date"
        label="Travel date"
        min={today}
        value={values.date}
        onChange={onChange}
        error={errors.date}
      />
      <button type="submit" className="button trip-search__submit">
        <Icon name="search" size={18} />
        Search
      </button>
    </form>
  );
}
