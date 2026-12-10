import { seedMockData } from './fixtures.js';

// In-memory state of the mock backend. In the browser it is saved to localStorage, so a page
// refresh keeps registered users and bookings (needed to test "stay signed in after refresh").
const STORAGE_KEY = 'bus-booking.mock-db';
const VERSION = 2; // 2: buses and routes (admin, #21)
const MAX_AGE_MS = 12 * 60 * 60 * 1000; // re-seed stale data so sample trips stay in the future

export const mockConfig = {
  holdMs: Number(import.meta.env.VITE_MOCK_HOLD_SECONDS ?? 300) * 1000,
  delayMs: Number(import.meta.env.VITE_MOCK_DELAY_MS ?? 0),
  maxQrMs: 10 * 60 * 1000,
  cancelCutoffMs: 2 * 60 * 60 * 1000,
  maxSeats: 5,
};

let state = null;
let persistent = false;

function fresh() {
  return { version: VERSION, ...seedMockData(Date.now()) };
}

export function enablePersistence() {
  persistent = true;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    state = saved?.version === VERSION && Date.now() - saved.seededAt < MAX_AGE_MS ? saved : fresh();
  } catch {
    state = fresh();
  }
  saveMockDb();
}

export function mockDb() {
  if (!state) state = fresh();
  return state;
}

export function saveMockDb() {
  if (persistent && state) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function resetMockDb() {
  state = fresh();
  saveMockDb();
  return state;
}
