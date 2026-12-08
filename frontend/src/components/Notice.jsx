/** A non-error message box. tone: info | success | warning. */
export function Notice({ tone = 'info', title, children, role }) {
  return (
    <div className={`alert alert--${tone}`} role={role ?? (tone === 'warning' ? 'alert' : 'status')}>
      {title && <p className="alert__title">{title}</p>}
      {children && <div className="alert__body">{children}</div>}
    </div>
  );
}
