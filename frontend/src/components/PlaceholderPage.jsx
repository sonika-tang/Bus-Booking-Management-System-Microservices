
export function PlaceholderPage({ title, issue, children }) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="placeholder">{`This screen is delivered in issue #${issue}.`}</p>
      {children}
    </section>
  );
}
