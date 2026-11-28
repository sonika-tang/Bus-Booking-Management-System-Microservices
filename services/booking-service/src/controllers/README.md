# controllers/

HTTP layer: read `req`, validate the input, call `services/`, and send `{ data }`. No SQL and no business rules.

```js
async function createBooking(req, res) {
  if (!Array.isArray(req.body.seatNumbers)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { seatNumbers: 'Required.' });
  }
  const booking = await bookingService.createBooking({ userId: req.user.userId, ...req.body }, req.id);
  res.status(201).json({ data: booking });
}
```

- Express 5 forwards thrown errors to the error handler, so no try/catch is needed.
- `health.controller.js` is shared. Every other controller here is yours.
