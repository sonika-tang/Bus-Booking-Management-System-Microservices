# clients/

One function per endpoint of another service, built on `utils/httpClient.js`. The rest of the service calls these functions and never uses `fetch` directly.

```js
async function getTrip(tripId, requestId) {
  const { status, body } = await callService({ service: 'schedule-service', baseUrl: config.scheduleServiceUrl,
    path: `/internal/trips/${encodeURIComponent(tripId)}`, requestId });
  if (status === 404) return null;
  return body.data;
}
```

- **These calls are the contract between two owners.** Change them only together with the other service's owner.
- Always pass `req.id`, so the request ID follows the call.
- In tests, mock them: `jest.mock('../src/clients/schedule.client')`.
