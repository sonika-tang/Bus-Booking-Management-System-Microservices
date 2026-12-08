
export function AppFooter() {
  return (
    <footer className="app-footer">
      <div className="container">
        <p>Bus Booking Management System · University DevOps project</p>
        {import.meta.env.VITE_API_MOCKS === 'true' && <p className="app-footer__mock">Mock mode: all data is simulated in your browser.</p>}
      </div>
    </footer>
  );
}
