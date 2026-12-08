import { Link } from 'react-router';
import { paths } from '../paths.js';

const STEPS = [
  { title: 'Search', body: 'Choose where you are going and when.' },
  { title: 'Choose seats', body: 'Pick up to 5 seats. They are held for 5 minutes.' },
  { title: 'Pay with KHQR', body: 'Scan with Bakong or any KHQR banking app.' },
];

export function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="container hero__inner">
          <h1 className="hero__title">Book your bus seat in minutes</h1>
          <p className="hero__subtitle">Search a route, pick your seats and pay securely with Bakong KHQR.</p>
          <div className="hero__actions">
            <Link className="button button--large" to={paths.tripSearch()}>
              Find a trip
            </Link>
            <Link className="button button--large button--ghost" to={paths.bookings()}>
              My bookings
            </Link>
          </div>
        </div>
      </section>
      <section className="container steps">
        {STEPS.map((step, index) => (
          <article className="card step" key={step.title}>
            <span className="step__number" aria-hidden="true">
              {index + 1}
            </span>
            <h2 className="step__title">{step.title}</h2>
            <p className="muted">{step.body}</p>
          </article>
        ))}
      </section>
    </>
  );
}
