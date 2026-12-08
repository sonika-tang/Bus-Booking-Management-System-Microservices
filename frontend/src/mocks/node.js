import { setupServer } from 'msw/node';
import { handlers } from './handlers.js';

// The same mock backend for Vitest.
export const server = setupServer(...handlers);
