import { Link, useNavigate } from 'react-router';
import { createTrip, listBuses, listRoutes } from '../../api/schedule.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useNow } from '../../hooks/useNow.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { FormField } from '../../components/FormField.jsx';
import { Loading } from '../../components/Loading.jsx';
import { SelectField } from '../../components/SelectField.jsx';
import { formatMoney, phnomPenhDate } from '../../utils/format.js';
import { paths } from '../../app/paths.js';
import { useAdminForm } from './useAdminForm.js';
import { validateTrip } from './adminValidation.js';
import { phnomPenhInputToIso, toPhnomPenhInput } from './adminTime.js';

const EMPTY = { routeId: '', busId: '', departureTime: '', arrivalTime: '', fare: '' };
const TIME_HINT = 'Phnom Penh time (UTC+7), whatever your computer’s timezone.';

/** Schedules a trip. Times are entered and sent as Phnom Penh time (see adminTime.js). */
export function NewTripPage() {
  const navigate = useNavigate();
  const options = useAsync(() => Promise.all([listRoutes(), listBuses()]), []);
  const now = useNow(60_000); // keeps the pickers' minimum current on a long-open page

  const form = useAdminForm({
    initial: EMPTY,
    validate: (values) => validateTrip(values),
    submit: async (values) => {
      const trip = await createTrip({
        busId: values.busId,
        routeId: values.routeId,
        departureTime: phnomPenhInputToIso(values.departureTime),
        arrivalTime: values.arrivalTime ? phnomPenhInputToIso(values.arrivalTime) : null,
        fare: Number(values.fare),
      });
      navigate(paths.adminTrips({ date: phnomPenhDate(trip.departureTime) }), { state: { createdTrip: trip } });
      return false; // leaving the page: no need to clear the form
    },
  });

  const header = (
    <div className="page-header">
      <h1>New trip</h1>
      <Link className="button button--secondary" to={paths.adminTrips()}>
        Back to trips
      </Link>
    </div>
  );

  if (options.loading) {
    return (
      <section className="page">
        {header}
        <Loading label="Loading routes and buses…" />
      </section>
    );
  }
  if (options.error) {
    return (
      <section className="page">
        {header}
        <ErrorMessage error={options.error} onRetry={options.reload} />
      </section>
    );
  }

  const [routes, buses] = options.data;
  if (routes.length === 0 || buses.length === 0) {
    const missingRoutes = routes.length === 0;
    return (
      <section className="page">
        {header}
        <EmptyState
          title={missingRoutes ? 'Add a route first' : 'Add a bus first'}
          description="A trip needs a route and a bus."
          action={
            <Link className="button" to={missingRoutes ? paths.adminRoutes() : paths.adminBuses()}>
              {missingRoutes ? 'Go to routes' : 'Go to buses'}
            </Link>
          }
        />
      </section>
    );
  }

  const minimum = toPhnomPenhInput(now);
  const fare = Number(form.values.fare);

  return (
    <section className="page">
      {header}
      <form className="card admin-form admin-form--wide" onSubmit={form.onSubmit} noValidate aria-label="New trip">
        <ErrorMessage error={form.formError} title={form.formError?.title} />
        <div className="admin-form__grid">
          <SelectField
            label="Route"
            placeholder="Choose a route"
            options={routes.map((route) => ({
              value: route.routeId,
              label: `${route.origin} → ${route.destination}`,
            }))}
            {...form.fieldProps('routeId')}
          />
          <SelectField
            label="Bus"
            placeholder="Choose a bus"
            options={buses.map((bus) => ({
              value: bus.busId,
              label: `${bus.name} · ${bus.plateNumber} · ${bus.seatCapacity} seats`,
            }))}
            {...form.fieldProps('busId')}
          />
          <FormField
            label="Departure"
            type="datetime-local"
            min={minimum}
            hint={TIME_HINT}
            {...form.fieldProps('departureTime')}
          />
          <FormField
            label="Arrival (optional)"
            type="datetime-local"
            min={form.values.departureTime || minimum}
            hint={TIME_HINT}
            {...form.fieldProps('arrivalTime')}
          />
          <FormField
            label="Fare per seat (KHR)"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            hint={Number.isInteger(fare) && fare > 0 ? formatMoney(fare) : 'Whole riel, e.g. 50000.'}
            {...form.fieldProps('fare')}
          />
        </div>
        <div className="actions">
          <button type="submit" className="button" disabled={form.submitting}>
            {form.submitting ? 'Creating…' : 'Create trip'}
          </button>
        </div>
      </form>
    </section>
  );
}
