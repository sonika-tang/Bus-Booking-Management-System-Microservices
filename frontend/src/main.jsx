import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource-variable/inter';
import './styles/global.css';

// Mock mode (npm run dev:mock): answer API calls in the browser before the app makes any.
// Vite replaces the condition with a constant, so normal builds contain no mock code.
async function enableMocks() {
  if (import.meta.env.VITE_API_MOCKS !== 'true') return;
  const { worker } = await import('./mocks/browser.js');
  await worker.start({ onUnhandledRequest: 'bypass', quiet: true });
}

enableMocks().then(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
