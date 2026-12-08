import { useState } from 'react';
import { RouterProvider } from 'react-router';
import { AppProviders } from './app/AppProviders.jsx';
import { createAppRouter } from './app/router.jsx';

export default function App() {
  const [router] = useState(createAppRouter);
  return (
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
