import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAsync } from '../../hooks/useAsync.js';
import { listLocations } from '../../api/schedule.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { Icon } from '../../components/Icon.jsx';
import { todayInPhnomPenh } from '../../utils/format.js';
import { hasSearch, readSearch, validateSearch } from './tripSearch.js';
import { SearchForm } from './SearchForm.jsx';
import { TripResults } from './TripResults.jsx';

/**
 * /trips: public trip search. The URL (?origin=&destination=&date=) is the search, so results can
 * be shared, reloaded, and stepped through with the browser's back and forward buttons.
 */
export function TripSearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const locations = useAsync(listLocations, []);

  const today = todayInPhnomPenh();
  const search = readSearch(searchParams);
  const searched = hasSearch(search);
  const errors = searched ? validateSearch(search, today) : {};
  const valid = searched && Object.keys(errors).length === 0;
  const query = searchParams.toString();

  const onSearch = (next) => {
    const nextQuery = new URLSearchParams(next).toString();
    // Searching again for the same thing reloads the results instead of doing nothing.
    if (nextQuery === query) setAttempt((value) => value + 1);
    else setSearchParams(next);
  };

  return (
    <section className="page page--wide container trip-search-page">
      <div className="page-header">
        <h1>Find a trip</h1>
      </div>

      {/* Keyed by the URL: back and forward rebuild the form from the search they return to. */}
      <SearchForm
        key={query}
        initial={{ ...search, date: search.date || today }}
        initialErrors={errors}
        today={today}
        locations={locations}
        onSearch={onSearch}
      />

      {valid && <TripResults key={`${query}#${attempt}`} search={search} />}

      {!searched && (
        <div className="card trip-search-page__start">
          <EmptyState
            icon={<Icon name="bus" size={24} />}
            title="Where are you going?"
            description="Choose your departure, destination and travel date to see the buses and their fares. No account needed."
          />
        </div>
      )}
    </section>
  );
}
