export function EmptyState({ title, description, action, icon = '🚌' }) {
  return (
    <div className="empty-state">
      <div className="empty-state__icon" aria-hidden="true">
        {icon}
      </div>
      <h2 className="empty-state__title">{title}</h2>
      {description && <p className="muted">{description}</p>}
      {action && <div className="empty-state__action">{action}</div>}
    </div>
  );
}
