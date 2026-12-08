import { Link, useRouteError } from 'react-router';
import { EmptyState } from '../../components/EmptyState.jsx';
import { paths } from '../paths.js';

/** Shown when a screen throws while rendering, instead of a blank page. */
export function RouteErrorPage() {
  const error = useRouteError();
  if (import.meta.env.DEV) console.error(error);
  return (
    <main className="page container">
      <EmptyState
        title="This page could not be displayed"
        description="Please reload the page. If it happens again, go back to the home page."
        action={
          <Link className="button" to={paths.home()} reloadDocument>
            Go to the home page
          </Link>
        }
      />
    </main>
  );
}
