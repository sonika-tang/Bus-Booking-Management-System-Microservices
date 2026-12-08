import { formatCountdown, formatMoney } from '../../utils/format.js';
import { DetailList } from '../../components/DetailList.jsx';

export function KhqrCard({ payment, remainingMs }) {
  const urgent = remainingMs < 60_000;
  return (
    <div className="khqr">
      <p className="muted">Scan with the Bakong app or any KHQR banking app.</p>
      <div className="khqr__frame">
        <img
          className="khqr__image"
          src={payment.qrImage}
          alt={`KHQR code for payment ${payment.paymentReference}`}
          width="260"
          height="260"
        />
      </div>
      <p className="khqr__amount">{formatMoney(payment.amount, payment.currency)}</p>
      <div className={urgent ? 'countdown countdown--urgent' : 'countdown'} role="timer" aria-live="off">
        <span>QR expires in</span>
        <span className="countdown__value">{formatCountdown(remainingMs)}</span>
      </div>
      <DetailList
        items={[
          { label: 'Payment reference', value: <span className="reference">{payment.paymentReference}</span> },
          { label: 'Booking reference', value: <span className="reference">{payment.bookingReference}</span> },
        ]}
      />
    </div>
  );
}
