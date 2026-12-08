import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from '../mocks/node.js';
import { resetMockDb } from '../mocks/db.js';
import { clearSession } from '../api/session.js';

// Every test talks to the mock backend; an unexpected request fails the test.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockDb();
  clearSession();
  localStorage.clear();
});

afterAll(() => server.close());
