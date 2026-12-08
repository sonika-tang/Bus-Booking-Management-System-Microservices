import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { checkPayment } from '../../api/payments.js';
import { isTransientError } from '../../api/ApiError.js';

// phase:
//   waiting         PENDING, checking every interval
//   confirming      PAID, waiting for the booking to become CONFIRMED (still checking)
//   confirmed       PAID and the booking is CONFIRMED (stopped)
//   paidUnconfirmed PAID but the booking was not confirmed after several checks (stopped)
//   failed | expired | error (stopped)
const POLLING = new Set(['waiting', 'confirming']);

function phaseFor(status) {
  if (status === 'PAID') return 'confirming';
  if (status === 'FAILED') return 'failed';
  if (status === 'EXPIRED') return 'expired';
  return 'waiting';
}

const initialFor = (payment) => ({
  paymentId: payment?.paymentId ?? null,
  payment: payment ?? null,
  bookingStatus: null,
  phase: payment ? phaseFor(payment.status) : 'idle',
  error: null,
  transientError: null,
});

/**
 * Asks the server about a payment every `intervalMs` (POST /api/payments/:id/check) until it is
 * PAID with a CONFIRMED booking, FAILED or EXPIRED. The browser never decides that a payment
 * succeeded: only the server's answer moves the phase forward.
 */
export function usePaymentPolling(
  payment,
  { intervalMs = 5000, expiryGraceMs = 15000, confirmAttempts = 6, check = checkPayment } = {},
) {
  const paymentId = payment?.paymentId ?? null;
  const [state, setState] = useState(() => initialFor(payment));
  const control = useRef(null);

  const getPayment = useEffectEvent(() => payment);
  const runCheck = useEffectEvent((id) => check(id));

  useEffect(() => {
    const start = getPayment();
    if (!start) return undefined;
    const expiresAt = Date.parse(start.expiresAt);
    let cancelled = false;
    let timer = null;
    let inFlight = false;
    let checkSoon = false;
    let paidChecks = 0;

    const update = (patch) =>
      setState((current) => ({ ...(current.paymentId === start.paymentId ? current : initialFor(start)), ...patch }));
    const pastGrace = () => Date.now() > expiresAt + expiryGraceMs;
    const schedule = () => {
      timer = setTimeout(tick, checkSoon ? 0 : intervalMs);
      checkSoon = false;
    };

    async function tick() {
      timer = null;
      if (cancelled) return;
      inFlight = true;
      try {
        const { bookingStatus, ...latest } = await runCheck(start.paymentId);
        if (cancelled) return;
        const base = { payment: latest, bookingStatus, transientError: null };
        if (latest.status === 'PAID') {
          if (bookingStatus === 'CONFIRMED') return update({ ...base, phase: 'confirmed' });
          paidChecks += 1;
          if (paidChecks >= confirmAttempts) return update({ ...base, phase: 'paidUnconfirmed' });
          update({ ...base, phase: 'confirming' });
          return schedule();
        }
        if (latest.status === 'FAILED' || latest.status === 'EXPIRED') {
          return update({ ...base, phase: phaseFor(latest.status) });
        }
        // Still PENDING. The server marks it EXPIRED on the first check after expiresAt;
        // if it never says so, stop anyway after a grace period.
        if (pastGrace()) return update({ ...base, phase: 'expired' });
        update({ ...base, phase: 'waiting' });
        schedule();
      } catch (error) {
        if (cancelled) return;
        if (isTransientError(error) && !pastGrace()) {
          update({ transientError: error });
          return schedule();
        }
        update({ phase: isTransientError(error) ? 'expired' : 'error', error });
      } finally {
        inFlight = false;
      }
    }

    control.current = {
      checkNow: () => {
        if (cancelled) return;
        if (inFlight) {
          checkSoon = true;
          return;
        }
        if (timer === null) return; // stopped
        clearTimeout(timer);
        tick();
      },
    };

    if (POLLING.has(phaseFor(start.status))) schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      control.current = null;
    };
  }, [paymentId, intervalMs, expiryGraceMs, confirmAttempts]);

  const checkNow = useCallback(() => control.current?.checkNow(), []);
  const current = state.paymentId === paymentId ? state : initialFor(payment);
  return { ...current, isPolling: POLLING.has(current.phase), checkNow };
}
