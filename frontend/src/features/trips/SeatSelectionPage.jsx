import { useSearchParams } from 'react-router';
import { PlaceholderPage } from '../../components/PlaceholderPage.jsx';
import { Notice } from '../../components/Notice.jsx';

export function SeatSelectionPage() {
  const [searchParams] = useSearchParams();
  const conflict = searchParams.get('conflict');
  return (
    <div className="container">
      {conflict !== null && (
        <Notice tone="warning">
          {conflict
            ? `Seats ${conflict.split(',').join(', ')} were just taken by another passenger. Please choose different seats.`
            : 'Some of your seats were just taken by another passenger. Please choose again.'}
        </Notice>
      )}
      <PlaceholderPage title="Choose your seats" issue={17} />
    </div>
  );
}
