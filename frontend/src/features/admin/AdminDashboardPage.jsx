import { Link } from 'react-router';
import { listTripsByDate } from '../../api/schedule.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useAuth } from '../auth/useAuth.js';
import { EmptyState } from '../../components/EmptyState.jsx';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';
import { Loading } from '../../components/Loading.jsx';
import { formatDate, formatTime, todayInPhnomPenh } from '../../utils/format.js';
import { paths } from '../../app/paths.js';

const SECTIONS = [
  { to: paths.adminBuses(), title: 'Buses', text: 'Add buses and their seat capacity.' },
  { to: paths.adminRoutes(), title: 'Routes', text: 'Add the city pairs that trips run between.' },
  { to: paths.adminTrips(), title: 'Trips & schedules', text: 'Schedule trips by day and cancel them.' },
  { to: paths.adminBookings(), title: 'Bookings', text: 'See who booked each trip.' },
];


export function AdminDashboardPage() {
  const { user } = useAuth();
  const today = todayInPhnomPenh();
  const trips = useAsync(() => listTripsByDate(today), [today]);

  let todayTrips;
  if (trips.loading) todayTrips = <Loading label="Loading today’s trips…" />;
  else if (trips.error) todayTrips = <ErrorMessage error={trips.error} onRetry={trips.reload} />;
  else {
    const scheduled = trips.data.filter((trip) => trip.status === 'SCHEDULED');
    todayTrips =
      scheduled.length === 0 ? (
        <EmptyState
          title="No scheduled trips today"
          action={
            <Link className="button" to={paths.adminNewTrip()}>
              Create a trip
            </Link>
          }
        />
      ) : (
        <ul className="admin-trip-list" aria-label="Today’s scheduled trips">
          {scheduled.map((trip) => (
            <li key={trip.tripId}>
              <Link to={paths.adminTripBookings(trip.tripId)}>
                <strong>{formatTime(trip.departureTime)}</strong> {`${trip.route.origin} → ${trip.route.destination}`}
              </Link>
              <span className="muted">{trip.bus.name}</span>
            </li>
          ))}
        </ul>
      );
  }

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>Admin dashboard</h1>
          <p className="muted">{`Welcome, ${user.fullName}. Manage buses, routes and trips, and check bookings.`}</p>
        </div>
      </div>
      <nav className="admin-sections" aria-label="Admin sections">
        {SECTIONS.map((section) => (
          <Link key={section.to} className="card admin-sections__item" to={section.to}>
            <span className="admin-sections__title">{section.title}</span>
            <span className="muted">{section.text}</span>
          </Link>
        ))}
      </nav>
      <div className="card">
        <div className="admin-card-header">
          <h2 className="card__title">{`Today’s scheduled trips · ${formatDate(today)}`}</h2>
          <Link className="button button--secondary button--small" to={paths.adminTrips({ date: today })}>
            All trips today
          </Link>
        </div>
        {todayTrips}
      </div>
    </section>
  );
}
