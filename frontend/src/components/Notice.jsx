import { Icon } from './Icon.jsx';

/** A non-error message box with its tone's icon. tone: info | success | warning. */
export function Notice({ tone = 'info', title, children, role }) {
  return (
    <div className={`alert alert--${tone}`} role={role ?? (tone === 'warning' ? 'alert' : 'status')}>
      <Icon name={tone} className="alert__icon" />
      <div className="alert__content">
        {title && <p className="alert__title">{title}</p>}
        {children && <div className="alert__body">{children}</div>}
      </div>
    </div>
  );
}
