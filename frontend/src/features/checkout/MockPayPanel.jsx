import { useState } from 'react';
import { mockPay } from '../../api/payments.js';
import { ErrorMessage } from '../../components/ErrorMessage.jsx';

export function MockPayPanel({ payment, onPaid, disabled }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (payment.provider !== 'MOCK') return null;

  const simulate = async () => {
    setBusy(true);
    setError(null);
    try {
      await mockPay(payment.paymentId);
      onPaid();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mock-panel" aria-label="Simulated payment (test mode)">
      <span className="mock-panel__label">Simulated payment (test mode)</span>
      <p>The payment provider is MOCK. This QR is not a real KHQR and no money moves.</p>
      <ErrorMessage error={error} />
      <button type="button" className="button button--secondary" onClick={simulate} disabled={busy || disabled}>
        {busy ? 'Simulating…' : 'Simulate payment'}
      </button>
    </section>
  );
}
