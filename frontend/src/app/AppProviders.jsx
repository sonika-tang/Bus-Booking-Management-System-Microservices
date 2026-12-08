import { AuthProvider } from '../features/auth/AuthProvider.jsx';

/** Context providers shared by the app and the tests. */
export function AppProviders({ children }) {
  return <AuthProvider>{children}</AuthProvider>;
}
