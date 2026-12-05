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

  it('retries after a failure, then gives up without crashing', async () => {
    authService.seedAdmin.mockRejectedValue(Object.assign(new Error('down'), { code: 'ECONNREFUSED' }));

    jobs.start();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(authService.seedAdmin).toHaveBeenCalledTimes(3); // first try + 2 retries
  });

  it('stop() cancels a pending retry', async () => {
    authService.seedAdmin.mockRejectedValue(new Error('down'));

    jobs.start();
    await jest.advanceTimersByTimeAsync(0);
    jobs.stop();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(authService.seedAdmin).toHaveBeenCalledTimes(1);
  });
});
