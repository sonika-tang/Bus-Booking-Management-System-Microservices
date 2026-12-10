import { createBrowserRouter } from 'react-router';
import { PassengerLayout } from './layouts/PassengerLayout.jsx';
import { AdminLayout } from './layouts/AdminLayout.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { RouteErrorPage } from './pages/RouteErrorPage.jsx';
import { ForbiddenPage } from './pages/ForbiddenPage.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { RegisterPage } from '../features/auth/RegisterPage.jsx';
import { RequireAuth } from '../features/auth/RequireAuth.jsx';
import { GuestOnly } from '../features/auth/GuestOnly.jsx';
import { ROLES } from '../features/auth/roles.js';
import { TripSearchPage } from '../features/trips/TripSearchPage.jsx';
import { SeatSelectionPage } from '../features/trips/SeatSelectionPage.jsx';
import { CheckoutReviewPage } from '../features/checkout/CheckoutReviewPage.jsx';
import { PaymentPage } from '../features/checkout/PaymentPage.jsx';
import { ConfirmationPage } from '../features/checkout/ConfirmationPage.jsx';
import { BookingListPage } from '../features/bookings/BookingListPage.jsx';
import { BookingDetailPage } from '../features/bookings/BookingDetailPage.jsx';
import { AdminDashboardPage } from '../features/admin/AdminDashboardPage.jsx';
import { BusesPage } from '../features/admin/BusesPage.jsx';
import { RoutesPage } from '../features/admin/RoutesPage.jsx';
import { TripsPage } from '../features/admin/TripsPage.jsx';
import { NewTripPage } from '../features/admin/NewTripPage.jsx';
import { TripBookingsPage } from '../features/admin/TripBookingsPage.jsx';
import { BookingsPage } from '../features/admin/BookingsPage.jsx';

// Every screen has its own route and feature folder (#15). Exported for tests (createMemoryRouter).
export const routes = [
  {
    path: '/',
    element: <PassengerLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <HomePage /> },
      {
        element: <GuestOnly />,
        children: [
          { path: 'login', element: <LoginPage /> },
          { path: 'register', element: <RegisterPage /> },
        ],
      },
      // Public: searching and seat availability need no account (#17).
      { path: 'trips', element: <TripSearchPage /> },
      { path: 'trips/:tripId', element: <SeatSelectionPage /> },
      // Booking and paying are PASSENGER-only in the contract.
      {
        element: <RequireAuth roles={[ROLES.PASSENGER]} />,
        children: [
          { path: 'checkout', element: <CheckoutReviewPage /> },
          { path: 'checkout/:bookingId/pay', element: <PaymentPage /> },
          { path: 'checkout/:bookingId/confirmed', element: <ConfirmationPage /> },
          { path: 'bookings', element: <BookingListPage /> },
          { path: 'bookings/:bookingId', element: <BookingDetailPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    path: '/admin',
    element: (
      <RequireAuth
        roles={[ROLES.ADMIN]}
        forbiddenElement={
          <PassengerLayout>
            <ForbiddenPage />
          </PassengerLayout>
        }
      />
    ),
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <AdminLayout />,
        children: [
          { index: true, element: <AdminDashboardPage /> },
          { path: 'buses', element: <BusesPage /> },
          { path: 'routes', element: <RoutesPage /> },
          { path: 'trips', element: <TripsPage /> },
          // 'new' is matched before ':tripId' (React Router ranks static segments first).
          { path: 'trips/new', element: <NewTripPage /> },
          { path: 'trips/:tripId', element: <TripBookingsPage /> },
          { path: 'bookings', element: <BookingsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
