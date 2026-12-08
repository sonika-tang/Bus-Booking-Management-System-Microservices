/** Shown only in mock mode (`npm run dev:mock`), where every trip, price and payment is simulated. */
export function DemoBanner() {
  if (import.meta.env.VITE_API_MOCKS !== 'true') return null;
  return (
    <div className="demo-banner" role="note">
      Demo mode: all trips, prices and payments are sample data.
    </div>
  );
}
