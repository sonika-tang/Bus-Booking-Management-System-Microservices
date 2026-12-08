import { setupWorker } from 'msw/browser';
import { handlers } from './handlers.js';
import { enablePersistence, resetMockDb } from './db.js';

enablePersistence();
globalThis.__resetMockData = resetMockDb;

export const worker = setupWorker(...handlers);
