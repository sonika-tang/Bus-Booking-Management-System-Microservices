import { useState } from 'react';
import { createRoute, listRoutes } from '../../api/schedule.js';
import { useAsync } from '../../hooks/useAsync.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { FormField } from '../../components/FormField.jsx';
import { Loading } from '../../components/Loading.jsx';
import { Notice } from '../../components/Notice.jsx';
import { useAdminForm } from './useAdminForm.js';
import { validateRoute } from './adminValidation.js';

const byCities = (a, b) => a.origin.localeCompare(b.origin) || a.destination.localeCompare(b.destination);

export function RoutesPage() {
  const routes = useAsync(() => listRoutes(), []);
  const [created, setCreated] = useState(null);

  // Suggest the cities already in use, so spelling stays consistent (search matches exact names).
  const cities = [...new Set((routes.data ?? []).flatMap((route) => [route.origin, route.destination]))].sort();

  const form = useAdminForm({
    initial: { origin: '', destination: '' },
    validate: validateRoute,
    onAttempt: () => setCreated(null),
    submit: async ({ origin, destination }) => {
      const route = await createRoute({ origin: origin.trim(), destination: destination.trim() });
      setCreated(route);
      if (routes.data) routes.setData([...routes.data, route].sort(byCities));
    },
  });

  let list;
  if (routes.loading) list = <Loading label="Loading routes…" />;
  else if (routes.error) list = <ErrorMessage error={routes.error} onRetry={routes.reload} />;
  else if (routes.data.length === 0) {
    list = <EmptyState title="No routes yet" description="Add the first route with the form." />;
  } else {
    list = (
      <div className="table-scroll">
        <table className="data-table data-table--cards">
          <caption className="visually-hidden">Routes</caption>
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col">To</th>
            </tr>
          </thead>
          <tbody>
            {routes.data.map((route) => (
              <tr key={route.routeId}>
                <td data-label="From">{route.origin}</td>
                <td data-label="To">{route.destination}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="page">
      <div className="page-header">
        <h1>Routes</h1>
      </div>
      <div className="admin-columns">
        <div className="card">
          <h2 className="card__title">All routes</h2>
          {list}
        </div>
        <form className="card admin-form" onSubmit={form.onSubmit} noValidate aria-labelledby="new-route-title">
          <h2 id="new-route-title" className="card__title">
            Add a route
          </h2>
          {created && <Notice tone="success">{`Route ${created.origin} → ${created.destination} added.`}</Notice>}
          <ErrorMessage error={form.formError} title={form.formError?.title} />
          <FormField
            label="From"
            list="admin-cities"
            autoComplete="off"
            maxLength={100}
            {...form.fieldProps('origin')}
          />
          <FormField
            label="To"
            list="admin-cities"
            autoComplete="off"
            maxLength={100}
            {...form.fieldProps('destination')}
          />
          <datalist id="admin-cities">
            {cities.map((city) => (
              <option key={city} value={city} />
            ))}
          </datalist>
          <button type="submit" className="button" disabled={form.submitting}>
            {form.submitting ? 'Adding…' : 'Add route'}
          </button>
        </form>
      </div>
    </section>
  );
}
