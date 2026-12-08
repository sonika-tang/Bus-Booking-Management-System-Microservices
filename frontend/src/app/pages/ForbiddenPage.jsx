import { Link } from 'react-router';
import { EmptyState } from '../../components/EmptyState.jsx';
import { paths } from '../paths.js';

export function ForbiddenPage() {
  return (
    <section className="page">
      <EmptyState
        title="Access denied"
        description="Your account does not have permission to open this page."
        action={
          <Link className="button" to={paths.home()}>
            Go to the home page
          </Link>
        }
      />
    </section>
  );
}
