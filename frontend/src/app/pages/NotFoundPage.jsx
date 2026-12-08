import { Link } from 'react-router';
import { Icon } from '../../components/Icon.jsx';
import { paths } from '../paths.js';

export function NotFoundPage() {
  return (
    <section className="error-page">
      <div className="error-page__inner">
        <span className="error-page__icon">
          <Icon name="notFound" size={32} />
        </span>
        <p className="error-page__code">404 · NOT FOUND</p>
        <h1 className="error-page__title">Page not found</h1>
        <div className="error-page__actions">
          <Link className="button" to={paths.home()}>
            Back to home
          </Link>
          <Link className="button button--secondary" to={paths.tripSearch()}>
            Search trips
          </Link>
        </div>
      </div>
    </section>
  );
}
