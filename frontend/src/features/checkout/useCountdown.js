import { useNow } from '../../hooks/useNow.js';

/** Milliseconds left until `isoTime` (never negative), refreshed every second. */
export function useCountdown(isoTime) {
  const now = useNow(1000);
  if (!isoTime) return 0;
  return Math.max(0, Date.parse(isoTime) - now);
}
