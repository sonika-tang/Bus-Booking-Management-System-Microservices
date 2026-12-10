import { useState } from 'react';
import { createBus, listBuses } from '../../api/schedule.js';
import { useAsync } from '../../hooks/useAsync.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { FormField } from '../../components/FormField.jsx';
import { Loading } from '../../components/Loading.jsx';
import { Notice } from '../../components/Notice.jsx';
import { useAdminForm } from './useAdminForm.js';
import { SEAT_CAPACITY, validateBus } from './adminValidation.js';

const byName = (a, b) => a.name.localeCompare(b.name);

export function BusesPage() {
  const buses = useAsync(() => listBuses(), []);
  const [created, setCreated] = useState(null);

  const form = useAdminForm({
    initial: { name: '', plateNumber: '', seatCapacity: '' },
    validate: validateBus,
    onAttempt: () => setCreated(null),
    submit: async ({ name, plateNumber, seatCapacity }) => {
      const bus = await createBus({
        name: name.trim(),
        plateNumber: plateNumber.trim(),
        seatCapacity: Number(seatCapacity),
      });
      setCreated(bus);
      if (buses.data) buses.setData([...buses.data, bus].sort(byName));
    },
  });

  let list;
  if (buses.loading) list = <Loading label="Loading buses…" />;
  else if (buses.error) list = <ErrorMessage error={buses.error} onRetry={buses.reload} />;
  else if (buses.data.length === 0) {
    list = <EmptyState title="No buses yet" description="Add the first bus with the form." />;
  } else {
    list = (
      <div className="table-scroll">
        <table className="data-table data-table--cards">
          <caption className="visually-hidden">Buses</caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Plate number</th>
              <th scope="col" className="data-table__num">
                Seats
              </th>
            </tr>
          </thead>
          <tbody>
            {buses.data.map((bus) => (
              <tr key={bus.busId}>
                <th scope="row" data-label="Name">
                  {bus.name}
                </th>
                <td data-label="Plate number">{bus.plateNumber}</td>
                <td data-label="Seats" className="data-table__num">
                  {bus.seatCapacity}
                </td>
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
        <h1>Buses</h1>
      </div>
      <div className="admin-columns">
        <div className="card">
          <h2 className="card__title">All buses</h2>
          {list}
        </div>
        <form className="card admin-form" onSubmit={form.onSubmit} noValidate aria-labelledby="new-bus-title">
          <h2 id="new-bus-title" className="card__title">
            Add a bus
          </h2>
          {created && <Notice tone="success">{`Bus ${created.name} (${created.plateNumber}) added.`}</Notice>}
          <ErrorMessage error={form.formError} title={form.formError?.title} />
          <FormField label="Name" placeholder="Express 03" maxLength={100} {...form.fieldProps('name')} />
          <FormField label="Plate number" placeholder="2A-1234" maxLength={20} {...form.fieldProps('plateNumber')} />
          <FormField
            label="Seat capacity"
            type="number"
            inputMode="numeric"
            min={SEAT_CAPACITY.min}
            max={SEAT_CAPACITY.max}
            step={1}
            hint={`${SEAT_CAPACITY.min} to ${SEAT_CAPACITY.max} seats.`}
            {...form.fieldProps('seatCapacity')}
          />
          <button type="submit" className="button" disabled={form.submitting}>
            {form.submitting ? 'Adding…' : 'Add bus'}
          </button>
        </form>
      </div>
    </section>
  );
}
