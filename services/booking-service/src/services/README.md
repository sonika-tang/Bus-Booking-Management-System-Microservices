# services/

The business rules of this service, as the API contract states them (for example "seat hold is 5 minutes" or "only `SCHEDULED` trips").

- Plain functions: they take plain values and return plain objects. They never touch `req` or `res`.
- They use the database only through `models/` and other services only through `clients/`.
- When a rule is broken, throw `AppError` with a contract error code (`409 SEAT_CONFLICT`, ...).
- They map database rows (snake_case) to API objects (camelCase).
