import { Link } from 'react-router';
import { EmptyState } from '../../components/EmptyState.jsx';
import { paths } from '../paths.js';

export function NotFoundPage() {
  return (
    <section className="page">
      <EmptyState
        title="Page not found"
        description="The page you are looking for does not exist."
        action={
          <Link className="button" to={paths.home()}>
            Go to the home page
          </Link>
        }
      />
    </section>
  );
}
