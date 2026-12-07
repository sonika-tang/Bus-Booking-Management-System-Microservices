'use strict';

jest.mock('../src/services/auth.service', () => ({ seedAdmin: jest.fn() }));

const authService = require('../src/services/auth.service');
const jobs = require('../src/jobs');

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
});

afterEach(() => {
  jobs.stop();
  jest.useRealTimers();
});

describe('startup job: admin seed', () => {
  it('seeds once at start', async () => {
    authService.seedAdmin.mockResolvedValue(true);

    jobs.start();
    await jest.advanceTimersByTimeAsync(0);

    expect(authService.seedAdmin).toHaveBeenCalledTimes(1);
  });

  it('retries after 2s, 5s and 10s, then every 30s, and stops once the seed works', async () => {
    const down = Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
    authService.seedAdmin
      .mockRejectedValueOnce(down) // first try
      .mockRejectedValueOnce(down) // +2s
      .mockRejectedValueOnce(down) // +5s
      .mockRejectedValueOnce(down) // +10s
      .mockRejectedValueOnce(down) // +30s
      .mockResolvedValueOnce(true); // +30s: works

    const calls = () => authService.seedAdmin.mock.calls.length;
    jobs.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(calls()).toBe(1);

    // Each retry happens exactly when its delay ends, not a millisecond earlier.
    for (const [delay, expected] of [
      [2000, 2],
      [5000, 3],
      [10_000, 4],
      [30_000, 5],
      [30_000, 6],
    ]) {
      await jest.advanceTimersByTimeAsync(delay - 1);
      expect(calls()).toBe(expected - 1);
      await jest.advanceTimersByTimeAsync(1);
      expect(calls()).toBe(expected);
    }

    await jest.advanceTimersByTimeAsync(5 * 60_000);
    expect(calls()).toBe(6); // succeeded: no more attempts
  });

  it('never gives up while the database stays down', async () => {
    authService.seedAdmin.mockRejectedValue(new Error('down'));

    jobs.start();
    await jest.advanceTimersByTimeAsync(10 * 60_000); // 10 minutes

    // 1 try, 3 quick retries (17s), then one every 30s for the remaining 583s = 19 more.
    expect(authService.seedAdmin).toHaveBeenCalledTimes(1 + 3 + 19);
  });

  it('stop() cancels a pending retry', async () => {
    authService.seedAdmin.mockRejectedValue(new Error('down'));

    jobs.start();
    await jest.advanceTimersByTimeAsync(0);
    jobs.stop();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(authService.seedAdmin).toHaveBeenCalledTimes(1);
  });

  it('stop() during the steady 30s retries also cancels them', async () => {
    authService.seedAdmin.mockRejectedValue(new Error('down'));

    jobs.start();
    await jest.advanceTimersByTimeAsync(2000 + 5000 + 10_000 + 30_000); // 5 attempts so far
    jobs.stop();
    await jest.advanceTimersByTimeAsync(10 * 60_000);

    expect(authService.seedAdmin).toHaveBeenCalledTimes(5);
  });

  it('stop() while an attempt is still running schedules no retry', async () => {
    let fail;
    authService.seedAdmin.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));

    jobs.start();
    jobs.stop();
    fail(new Error('down'));
    await jest.advanceTimersByTimeAsync(60_000);

    expect(authService.seedAdmin).toHaveBeenCalledTimes(1);
  });
});
